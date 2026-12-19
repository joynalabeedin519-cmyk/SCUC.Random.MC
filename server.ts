import 'dotenv/config';
import crypto from 'crypto';
import express, { Request, Response, NextFunction } from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import { initializeApp as initAdminApp, getApps, getApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth, DecodedIdToken } from 'firebase-admin/auth';
import {
  DEFAULT_LIVE_POST,
  DEFAULT_PLATFORM_SETTINGS,
  PRIMARY_ADMIN_EMAIL,
  REACTION_EMOJIS,
  VALIDATION_LIMITS,
  containsBlockedLink,
  isSafeImageUrl,
  type ActiveSessionSnapshot,
  type DailyTelemetryPoint,
  type LivePost,
  type PlatformSettings,
  type Region,
  type TrafficPoint,
} from './src/shared/types';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as {
  projectId: string;
};

// Verify-only Firebase Admin initialization (requires zero IAM permissions)
const adminApp = getApps().length
  ? getApp()
  : initAdminApp({ projectId: firebaseConfig.projectId });
const adminAuth = getAdminAuth(adminApp);

const app = express();
app.use(express.json({ limit: '1mb' }));

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024 });

interface ClientSession {
  ws: WebSocket;
  sessionHash: string;
  region: Region;
  interests: string[];
  status: 'idle' | 'queued' | 'chatting';
  queuedAt: number | null;
  connectedAt: number;
  roomId: string | null;
  messageCount: number;
  messageTimestamps: number[];
  voiceChunkTimestamps: number[];
}

interface EphemeralRoom {
  id: string;
  region: Region;
  a: string;
  b: string;
  sharedInterests: string[];
  createdAt: number;
}

// Purely ephemeral in-memory state — chats are never persisted
const sessions = new Map<string, ClientSession>();
const rooms = new Map<string, EphemeralRoom>();
const queue: string[] = [];
const bannedHashes = new Set<string>();
const authorizedAdminEmails = new Set<string>([PRIMARY_ADMIN_EMAIL.toLowerCase()]);
let runtimeSettings: PlatformSettings = { ...DEFAULT_PLATFORM_SETTINGS };
const recentMessageTimes: number[] = [];
const startedAt = Date.now();

// Aggregate-only persistent telemetry (ZERO message content or personal info ever stored)
const telemetryDir = path.resolve(__dirname, '.data');
const telemetryFile = path.join(telemetryDir, 'telemetry.json');
const livePostFile = path.join(telemetryDir, 'live_post.json');

function loadPersistedLivePost(): LivePost {
  try {
    if (fs.existsSync(livePostFile)) {
      const parsed = JSON.parse(fs.readFileSync(livePostFile, 'utf-8')) as Partial<LivePost>;
      const imageUrl = typeof parsed.imageUrl === 'string' && isSafeImageUrl(parsed.imageUrl)
        ? parsed.imageUrl
        : '';
      return {
        id: typeof parsed.id === 'string' ? parsed.id.slice(0, 80) : '',
        enabled: Boolean(parsed.enabled),
        title: typeof parsed.title === 'string' ? parsed.title.slice(0, 100) : '',
        caption: typeof parsed.caption === 'string' ? parsed.caption.slice(0, 280) : '',
        imageUrl,
        updatedBy: typeof parsed.updatedBy === 'string' ? parsed.updatedBy.slice(0, 160) : PRIMARY_ADMIN_EMAIL,
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
      };
    }
  } catch {
    // Fallback to empty disabled live post
  }
  return { ...DEFAULT_LIVE_POST };
}

let runtimeLivePost: LivePost = loadPersistedLivePost();

function savePersistedLivePost(post: LivePost): void {
  try {
    fs.mkdirSync(telemetryDir, { recursive: true });
    fs.writeFileSync(livePostFile, JSON.stringify(post), 'utf-8');
  } catch {
    // Non-fatal
  }
}

interface PersistedTelemetry {
  totalMessagesAllTime: number;
  totalVisitsAllTime: number;
  totalChatsAllTime: number;
  totalBlockedLinksAllTime: number;
  peakOnlineAllTime: number;
  days: Record<string, DailyTelemetryPoint>;
}

function loadPersistedTelemetry(): PersistedTelemetry {
  try {
    if (fs.existsSync(telemetryFile)) {
      const parsed = JSON.parse(fs.readFileSync(telemetryFile, 'utf-8')) as Partial<PersistedTelemetry>;
      return {
        totalMessagesAllTime: Number(parsed.totalMessagesAllTime) || 0,
        totalVisitsAllTime: Number(parsed.totalVisitsAllTime) || 0,
        totalChatsAllTime: Number(parsed.totalChatsAllTime) || 0,
        totalBlockedLinksAllTime: Number(parsed.totalBlockedLinksAllTime) || 0,
        peakOnlineAllTime: Number(parsed.peakOnlineAllTime) || 0,
        days: parsed.days && typeof parsed.days === 'object' ? parsed.days : {},
      };
    }
  } catch {
    // Fallback to zeroed aggregate telemetry
  }
  return {
    totalMessagesAllTime: 0,
    totalVisitsAllTime: 0,
    totalChatsAllTime: 0,
    totalBlockedLinksAllTime: 0,
    peakOnlineAllTime: 0,
    days: {},
  };
}

const persistedTelemetry = loadPersistedTelemetry();
let saveTelemetryTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleTelemetrySave(): void {
  if (saveTelemetryTimer) return;
  saveTelemetryTimer = setTimeout(() => {
    saveTelemetryTimer = null;
    try {
      fs.mkdirSync(telemetryDir, { recursive: true });
      // Keep last 45 days in disk history
      const sortedDates = Object.keys(persistedTelemetry.days).sort();
      while (sortedDates.length > 45) {
        const oldest = sortedDates.shift();
        if (oldest) delete persistedTelemetry.days[oldest];
      }
      fs.writeFileSync(telemetryFile, JSON.stringify(persistedTelemetry), 'utf-8');
    } catch {
      // Non-fatal; in-memory counters continue normally
    }
  }, 1500);
}

let telemetryDayKey = new Date().toISOString().slice(0, 10);
function ensureDayEntry(dateKey: string): DailyTelemetryPoint {
  if (!persistedTelemetry.days[dateKey]) {
    persistedTelemetry.days[dateKey] = {
      date: dateKey,
      messages: 0,
      visits: 0,
      chats: 0,
      blockedLinks: 0,
      peakOnline: 0,
    };
  }
  return persistedTelemetry.days[dateKey];
}

let messagesToday = ensureDayEntry(telemetryDayKey).messages;
let visitsToday = ensureDayEntry(telemetryDayKey).visits;
let chatsToday = ensureDayEntry(telemetryDayKey).chats;
let peakOnlineToday = ensureDayEntry(telemetryDayKey).peakOnline;
let blockedLinksToday = ensureDayEntry(telemetryDayKey).blockedLinks;
const seenVisitHashesToday = new Set<string>();
const perSecondBuckets = new Map<number, number>();
const allowedReactionSet = new Set<string>(REACTION_EMOJIS);

function syncTelemetryDay(): void {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== telemetryDayKey) {
    telemetryDayKey = today;
    const entry = ensureDayEntry(today);
    messagesToday = entry.messages;
    visitsToday = entry.visits;
    chatsToday = entry.chats;
    peakOnlineToday = Math.max(entry.peakOnline, sessions.size);
    entry.peakOnline = peakOnlineToday;
    blockedLinksToday = entry.blockedLinks;
    seenVisitHashesToday.clear();
    scheduleTelemetrySave();
  }
}

function recordMessageMetric(now: number): void {
  syncTelemetryDay();
  messagesToday += 1;
  persistedTelemetry.totalMessagesAllTime += 1;
  const entry = ensureDayEntry(telemetryDayKey);
  entry.messages = messagesToday;
  scheduleTelemetrySave();

  recentMessageTimes.push(now);
  while (recentMessageTimes.length > 0 && now - recentMessageTimes[0] > 60_000) {
    recentMessageTimes.shift();
  }
  const sec = Math.floor(now / 1000);
  perSecondBuckets.set(sec, (perSecondBuckets.get(sec) || 0) + 1);
  // Keep only last 45 seconds of buckets
  for (const key of perSecondBuckets.keys()) {
    if (sec - key > 45) perSecondBuckets.delete(key);
  }
}

function buildDailyHistory(): DailyTelemetryPoint[] {
  syncTelemetryDay();
  return Object.values(persistedTelemetry.days)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 30);
}

function buildRecentTraffic(now: number): TrafficPoint[] {
  const curSec = Math.floor(now / 1000);
  const points: TrafficPoint[] = [];
  for (let i = 19; i >= 0; i--) {
    const sec = curSec - i;
    points.push({
      label: i === 0 ? 'now' : `-${i}s`,
      messages: perSecondBuckets.get(sec) || 0,
    });
  }
  return points;
}

function hashSession(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16);
}

function sendJson(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function sanitizeInterests(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of input) {
    if (typeof item !== 'string') continue;
    const cleaned = item.trim().toLowerCase().replace(/[^a-z0-9\s\u0980-\u09ff-]/g, '').slice(0, VALIDATION_LIMITS.interestMaxLength);
    if (cleaned && !seen.has(cleaned)) {
      seen.add(cleaned);
      out.push(cleaned);
      if (out.length >= VALIDATION_LIMITS.interestMaxCount) break;
    }
  }
  return out;
}

function filterMessageText(text: string): { text: string; filtered: boolean } {
  if (!runtimeSettings.profanityFilterEnabled) {
    return { text, filtered: false };
  }
  let output = text;
  let filtered = false;
  for (const rawWord of runtimeSettings.blockedWords) {
    const word = rawWord.trim();
    if (!word || word.length < 2) continue;
    const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, 'gi');
    if (regex.test(output)) {
      filtered = true;
      output = output.replace(regex, '*'.repeat(Math.min(word.length, 6)));
    }
  }
  return { text: output, filtered };
}

function removeFromQueue(sessionHash: string): void {
  const idx = queue.indexOf(sessionHash);
  if (idx !== -1) queue.splice(idx, 1);
}

function broadcastStats(): void {
  const payload = {
    type: 'stats',
    onlineCount: sessions.size,
    activeChats: rooms.size,
    queuedCount: queue.length,
    maintenanceMode: runtimeSettings.maintenanceMode,
  };
  for (const session of sessions.values()) {
    sendJson(session.ws, payload);
  }
}

function publicSettingsPayload() {
  return {
    siteOnline: runtimeSettings.siteOnline,
    chatEnabled: runtimeSettings.chatEnabled,
    maintenanceMode: runtimeSettings.maintenanceMode,
    maintenanceMessage: runtimeSettings.maintenanceMessage,
    bangladeshEnabled: runtimeSettings.bangladeshEnabled,
    worldwideEnabled: runtimeSettings.worldwideEnabled,
    reactionsEnabled: runtimeSettings.reactionsEnabled,
    repliesEnabled: runtimeSettings.repliesEnabled,
    readReceiptsEnabled: runtimeSettings.readReceiptsEnabled,
    typingIndicatorEnabled: runtimeSettings.typingIndicatorEnabled,
    voicePttEnabled: runtimeSettings.voicePttEnabled,
    linkBlockerEnabled: runtimeSettings.linkBlockerEnabled,
    reportingEnabled: runtimeSettings.reportingEnabled,
    swarmEffectsEnabled: runtimeSettings.swarmEffectsEnabled,
    soundEffectsEnabled: runtimeSettings.soundEffectsEnabled,
    languageSwitcherEnabled: runtimeSettings.languageSwitcherEnabled,
    announcementEnabled: runtimeSettings.announcementEnabled,
    announcementText: runtimeSettings.announcementText,
    requireAgeGate: runtimeSettings.requireAgeGate,
    profanityFilterEnabled: runtimeSettings.profanityFilterEnabled,
    maxMessagesPerMinute: runtimeSettings.maxMessagesPerMinute,
    defaultRegion: runtimeSettings.defaultRegion,
  };
}

function broadcastSettings(): void {
  const payload = {
    type: 'settings',
    settings: publicSettingsPayload(),
  };
  for (const session of sessions.values()) {
    sendJson(session.ws, payload);
  }
}

function closeRoom(sessionHash: string, notifySelf: boolean): void {
  const session = sessions.get(sessionHash);
  if (!session || !session.roomId) return;
  const roomId = session.roomId;
  const room = rooms.get(roomId);

  // Permanently delete room reference from RAM
  rooms.delete(roomId);
  session.roomId = null;
  session.status = 'idle';

  if (room) {
    const partnerHash = room.a === sessionHash ? room.b : room.a;
    const partner = sessions.get(partnerHash);
    if (partner && partner.roomId === roomId) {
      partner.roomId = null;
      partner.status = 'idle';
      sendJson(partner.ws, { type: 'partner_left', roomId });
    }
  }

  if (notifySelf) {
    sendJson(session.ws, { type: 'chat_ended', roomId });
  }
  broadcastStats();
}

function findMatchFor(seeker: ClientSession): void {
  if (seeker.status !== 'queued') return;
  const now = Date.now();
  const waitMs = seeker.queuedAt ? now - seeker.queuedAt : 0;

  let bestIndex = -1;
  let bestShared: string[] = [];

  for (let i = 0; i < queue.length; i++) {
    const candidateHash = queue[i];
    if (candidateHash === seeker.sessionHash) continue;
    const candidate = sessions.get(candidateHash);
    if (!candidate || candidate.status !== 'queued' || bannedHashes.has(candidateHash)) {
      continue;
    }
    if (candidate.region !== seeker.region) continue;

    const shared = seeker.interests.filter((topic) => candidate.interests.includes(topic));
    if (shared.length > 0 && shared.length > bestShared.length) {
      bestIndex = i;
      bestShared = shared;
    } else if (bestIndex === -1) {
      const candidateWait = candidate.queuedAt ? now - candidate.queuedAt : 0;
      const neitherHasTopics = seeker.interests.length === 0 && candidate.interests.length === 0;
      if (neitherHasTopics || waitMs >= 4500 || candidateWait >= 4500) {
        bestIndex = i;
        bestShared = shared;
      }
    }
  }

  if (bestIndex === -1) return;

  const partnerHash = queue[bestIndex];
  const partner = sessions.get(partnerHash);
  if (!partner) return;

  removeFromQueue(seeker.sessionHash);
  removeFromQueue(partnerHash);

  const roomId = `rm_${crypto.randomBytes(6).toString('hex')}`;
  const room: EphemeralRoom = {
    id: roomId,
    region: seeker.region,
    a: seeker.sessionHash,
    b: partner.sessionHash,
    sharedInterests: bestShared,
    createdAt: Date.now(),
  };

  rooms.set(roomId, room);
  syncTelemetryDay();
  chatsToday += 1;
  persistedTelemetry.totalChatsAllTime += 1;
  ensureDayEntry(telemetryDayKey).chats = chatsToday;
  scheduleTelemetrySave();
  seeker.roomId = roomId;
  seeker.status = 'chatting';
  seeker.queuedAt = null;
  partner.roomId = roomId;
  partner.status = 'chatting';
  partner.queuedAt = null;

  sendJson(seeker.ws, {
    type: 'matched',
    roomId,
    region: room.region,
    partnerHash: partner.sessionHash,
    sharedInterests: bestShared,
  });
  sendJson(partner.ws, {
    type: 'matched',
    roomId,
    region: room.region,
    partnerHash: seeker.sessionHash,
    sharedInterests: bestShared,
  });

  broadcastStats();
}

// Re-check waiting queue every 2s so topic-less fallback activates naturally
setInterval(() => {
  if (queue.length < 2) return;
  const snapshot = [...queue];
  for (const hash of snapshot) {
    const s = sessions.get(hash);
    if (s && s.status === 'queued') {
      findMatchFor(s);
    }
  }
}, 2000);

wss.on('connection', (ws, req) => {
  const url = new URL(req.url || '/ws', 'http://localhost');
  const rawToken = url.searchParams.get('sid') || crypto.randomUUID();
  const sessionHash = hashSession(rawToken);

  // If the same tab reconnects, close previous socket cleanly
  const existingSession = sessions.get(sessionHash);
  if (existingSession) {
    closeRoom(sessionHash, false);
    removeFromQueue(sessionHash);
    if (existingSession.ws !== ws && existingSession.ws.readyState === WebSocket.OPEN) {
      existingSession.ws.close(1000, 'replaced');
    }
  }

  const session: ClientSession = {
    ws,
    sessionHash,
    region: runtimeSettings.defaultRegion,
    interests: [],
    status: 'idle',
    queuedAt: null,
    connectedAt: Date.now(),
    roomId: null,
    messageCount: 0,
    messageTimestamps: [],
    voiceChunkTimestamps: [],
  };

  sessions.set(sessionHash, session);
  syncTelemetryDay();
  if (!seenVisitHashesToday.has(sessionHash)) {
    seenVisitHashesToday.add(sessionHash);
    visitsToday += 1;
    persistedTelemetry.totalVisitsAllTime += 1;
    ensureDayEntry(telemetryDayKey).visits = visitsToday;
    scheduleTelemetrySave();
  }
  if (sessions.size > peakOnlineToday) {
    peakOnlineToday = sessions.size;
    ensureDayEntry(telemetryDayKey).peakOnline = peakOnlineToday;
    scheduleTelemetrySave();
  }
  if (sessions.size > persistedTelemetry.peakOnlineAllTime) {
    persistedTelemetry.peakOnlineAllTime = sessions.size;
    scheduleTelemetrySave();
  }

  sendJson(ws, {
    type: 'welcome',
    sessionHash,
    banned: bannedHashes.has(sessionHash),
    onlineCount: sessions.size,
    activeChats: rooms.size,
    queuedCount: queue.length,
    settings: publicSettingsPayload(),
    livePost: runtimeLivePost,
  });
  broadcastStats();

  ws.on('message', (raw) => {
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(String(raw)) as Record<string, unknown>;
    } catch {
      return;
    }

    const type = String(data.type || '');

    if (bannedHashes.has(session.sessionHash)) {
      sendJson(ws, { type: 'banned' });
      return;
    }

    if (type === 'join_queue') {
      if (!runtimeSettings.siteOnline || !runtimeSettings.chatEnabled || runtimeSettings.maintenanceMode) {
        sendJson(ws, {
          type: 'maintenance',
          message: runtimeSettings.maintenanceMessage,
        });
        return;
      }

      const region: Region = data.region === 'worldwide' ? 'worldwide' : 'bangladesh';
      if (region === 'bangladesh' && !runtimeSettings.bangladeshEnabled) {
        sendJson(ws, {
          type: 'feature_disabled',
          message: 'Bangladesh chat is currently turned off by the administrator.',
        });
        return;
      }
      if (region === 'worldwide' && !runtimeSettings.worldwideEnabled) {
        sendJson(ws, {
          type: 'feature_disabled',
          message: 'Worldwide chat is currently turned off by the administrator.',
        });
        return;
      }

      closeRoom(session.sessionHash, false);
      removeFromQueue(session.sessionHash);

      session.region = region;
      session.interests = sanitizeInterests(data.interests);
      session.status = 'queued';
      session.queuedAt = Date.now();
      queue.push(session.sessionHash);

      sendJson(ws, { type: 'queued', region, interests: session.interests });
      findMatchFor(session);
      broadcastStats();
      return;
    }

    if (type === 'leave_queue') {
      removeFromQueue(session.sessionHash);
      if (session.status === 'queued') {
        session.status = 'idle';
        session.queuedAt = null;
      }
      sendJson(ws, { type: 'queue_left' });
      broadcastStats();
      return;
    }

    if (type === 'leave_chat') {
      removeFromQueue(session.sessionHash);
      closeRoom(session.sessionHash, true);
      return;
    }

    if (type === 'typing') {
      if (!runtimeSettings.typingIndicatorEnabled) return;
      if (!session.roomId) return;
      const room = rooms.get(session.roomId);
      if (!room) return;
      const partnerHash = room.a === session.sessionHash ? room.b : room.a;
      const partner = sessions.get(partnerHash);
      if (partner) {
        sendJson(partner.ws, {
          type: 'typing',
          isTyping: Boolean(data.isTyping),
        });
      }
      return;
    }

    // Relays ONLY WebRTC SDP/ICE signaling JSON between paired peers (ZERO audio touches server)
    if (type === 'rtc_signal') {
      if (!runtimeSettings.voicePttEnabled) return;
      if (!session.roomId) return;
      const room = rooms.get(session.roomId);
      if (!room) return;
      const signalType = data.signalType;
      if (signalType !== 'offer' && signalType !== 'answer' && signalType !== 'ice') return;
      if (!data.payload || typeof data.payload !== 'object') return;
      const partnerHash = room.a === session.sessionHash ? room.b : room.a;
      const partner = sessions.get(partnerHash);
      if (partner) {
        sendJson(partner.ws, {
          type: 'rtc_signal',
          signalType,
          payload: data.payload,
        });
      }
      return;
    }

    // Ephemeral RAM-only voice chunk relay fallback for cross-network mobile data / strict NATs.
    // ZERO storage: chunks are validated, forwarded directly to the matched peer socket, and never saved or logged.
    if (type === 'voice_chunk') {
      if (!runtimeSettings.voicePttEnabled) return;
      if (!session.roomId) return;
      const room = rooms.get(session.roomId);
      if (!room) return;

      const messageId = typeof data.messageId === 'string' ? data.messageId.trim() : '';
      const mimeType = typeof data.mimeType === 'string' ? data.mimeType.trim().toLowerCase() : '';
      const chunkIndex = data.chunkIndex;
      const totalChunks = data.totalChunks;
      const durationSec = data.durationSec;
      const chunkData = data.data;

      if (
        !messageId ||
        messageId.length > 64 ||
        !mimeType.startsWith('audio/') ||
        mimeType.length > 80 ||
        typeof chunkIndex !== 'number' ||
        typeof totalChunks !== 'number' ||
        !Number.isInteger(chunkIndex) ||
        !Number.isInteger(totalChunks) ||
        totalChunks < 1 ||
        totalChunks > 80 ||
        chunkIndex < 0 ||
        chunkIndex >= totalChunks ||
        typeof chunkData !== 'string' ||
        chunkData.length === 0 ||
        chunkData.length > 32_000
      ) {
        return;
      }

      const now = Date.now();
      session.voiceChunkTimestamps = session.voiceChunkTimestamps.filter((t) => now - t < 10_000);
      if (session.voiceChunkTimestamps.length >= 160) return;
      session.voiceChunkTimestamps.push(now);

      const safeDuration =
        typeof durationSec === 'number' && Number.isFinite(durationSec)
          ? Math.min(30, Math.max(1, Math.round(durationSec)))
          : 1;

      const partnerHash = room.a === session.sessionHash ? room.b : room.a;
      const partner = sessions.get(partnerHash);
      if (partner && partner.ws.readyState === WebSocket.OPEN) {
        sendJson(partner.ws, {
          type: 'voice_chunk',
          messageId,
          mimeType,
          chunkIndex,
          totalChunks,
          durationSec: safeDuration,
          data: chunkData,
        });
      }
      return;
    }

    if (type === 'seen') {
      if (!runtimeSettings.readReceiptsEnabled) return;
      if (!session.roomId) return;
      const room = rooms.get(session.roomId);
      if (!room) return;
      const lastMessageId =
        typeof data.lastMessageId === 'string' ? data.lastMessageId.slice(0, 64) : '';
      if (!lastMessageId) return;

      const partnerHash = room.a === session.sessionHash ? room.b : room.a;
      const partner = sessions.get(partnerHash);
      if (partner) {
        sendJson(partner.ws, {
          type: 'messages_seen',
          lastMessageId,
        });
      }
      return;
    }

    if (type === 'react') {
      if (!runtimeSettings.reactionsEnabled) return;
      if (!session.roomId) return;
      const room = rooms.get(session.roomId);
      if (!room) return;
      const messageId = typeof data.messageId === 'string' ? data.messageId.slice(0, 64) : '';
      const emoji = typeof data.emoji === 'string' ? data.emoji : '';
      if (!messageId) return;
      if (emoji !== '' && !allowedReactionSet.has(emoji)) return;

      sendJson(ws, {
        type: 'reaction_ack',
        messageId,
        emoji: emoji || null,
      });

      const partnerHash = room.a === session.sessionHash ? room.b : room.a;
      const partner = sessions.get(partnerHash);
      if (partner) {
        sendJson(partner.ws, {
          type: 'reaction',
          messageId,
          emoji: emoji || null,
        });
      }
      return;
    }

    if (type === 'message') {
      if (!runtimeSettings.siteOnline || !runtimeSettings.chatEnabled) {
        sendJson(ws, {
          type: 'maintenance',
          message: runtimeSettings.maintenanceMessage,
        });
        return;
      }
      if (!session.roomId) return;
      const room = rooms.get(session.roomId);
      if (!room) return;
      const rawText = typeof data.text === 'string' ? data.text.trim() : '';
      if (!rawText) return;
      const clipped = rawText.slice(0, VALIDATION_LIMITS.messageMaxLength);

      // Strict link blocking (when enabled from Admin Center)
      if (runtimeSettings.linkBlockerEnabled && containsBlockedLink(clipped)) {
        syncTelemetryDay();
        blockedLinksToday += 1;
        persistedTelemetry.totalBlockedLinksAllTime += 1;
        ensureDayEntry(telemetryDayKey).blockedLinks = blockedLinksToday;
        scheduleTelemetrySave();
        sendJson(ws, { type: 'link_blocked' });
        return;
      }

      // Sliding window rate limiter
      const now = Date.now();
      session.messageTimestamps = session.messageTimestamps.filter((ts) => now - ts < 60_000);
      if (session.messageTimestamps.length >= runtimeSettings.maxMessagesPerMinute) {
        sendJson(ws, { type: 'rate_limited' });
        return;
      }
      session.messageTimestamps.push(now);
      session.messageCount += 1;

      recordMessageMetric(now);

      const { text, filtered } = filterMessageText(clipped);
      const msgId = `msg_${crypto.randomBytes(5).toString('hex')}`;
      const timestamp = new Date(now).toISOString();

      // Sanitize optional reply reference and flip perspective for partner
      let ackReply: { id: string; sender: 'me' | 'stranger'; text: string } | undefined;
      let partnerReply: { id: string; sender: 'me' | 'stranger'; text: string } | undefined;
      if (runtimeSettings.repliesEnabled && data.replyTo && typeof data.replyTo === 'object') {
        const rawReply = data.replyTo as Record<string, unknown>;
        const rId = typeof rawReply.id === 'string' ? rawReply.id.slice(0, 64) : '';
        const rText = typeof rawReply.text === 'string' ? rawReply.text.trim().slice(0, 160) : '';
        const rSender = rawReply.sender === 'me' ? 'me' : 'stranger';
        if (rId && rText) {
          const filteredReply = filterMessageText(rText).text;
          ackReply = { id: rId, sender: rSender, text: filteredReply };
          partnerReply = {
            id: rId,
            sender: rSender === 'me' ? 'stranger' : 'me',
            text: filteredReply,
          };
        }
      }

      sendJson(ws, {
        type: 'message_ack',
        id: msgId,
        text,
        timestamp,
        filtered,
        ...(ackReply ? { replyTo: ackReply } : {}),
      });

      const partnerHash = room.a === session.sessionHash ? room.b : room.a;
      const partner = sessions.get(partnerHash);
      if (partner) {
        sendJson(partner.ws, {
          type: 'message',
          id: msgId,
          text,
          timestamp,
          filtered,
          ...(partnerReply ? { replyTo: partnerReply } : {}),
        });
      }
    }
  });

  // Closing/refreshing the tab immediately destroys the ephemeral room & queue entry
  ws.on('close', () => {
    const current = sessions.get(sessionHash);
    if (current && current.ws === ws) {
      removeFromQueue(sessionHash);
      closeRoom(sessionHash, false);
      sessions.delete(sessionHash);
      broadcastStats();
    }
  });
});

// Public health & aggregate stats
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ status: 'ok', service: 'SCUC.Random.MC' });
});

app.get('/api/stats', (_req: Request, res: Response) => {
  res.json({
    onlineCount: sessions.size,
    activeChats: rooms.size,
    queuedCount: queue.length,
    maintenanceMode: runtimeSettings.maintenanceMode,
  });
});

// Admin Auth Middleware — strictly verifies Firebase ID token + verified admin email
interface AuthedRequest extends Request {
  adminUser?: DecodedIdToken;
}

async function requireAdmin(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Missing admin authentication token.' });
    return;
  }
  const idToken = header.slice('Bearer '.length).trim();
  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    const email = (decoded.email || '').toLowerCase();
    if (!decoded.email_verified || !authorizedAdminEmails.has(email)) {
      res.status(403).json({ error: 'Access denied. Admin privileges required.' });
      return;
    }
    req.adminUser = decoded;
    next();
  } catch {
    res.status(401).json({ error: 'Invalid or expired authentication token.' });
  }
}

app.get('/api/admin/overview', requireAdmin, (_req: AuthedRequest, res: Response) => {
  const now = Date.now();
  syncTelemetryDay();
  while (recentMessageTimes.length > 0 && now - recentMessageTimes[0] > 60_000) {
    recentMessageTimes.shift();
  }
  const curSec = Math.floor(now / 1000);
  const messagesLastSecond =
    (perSecondBuckets.get(curSec) || 0) + (perSecondBuckets.get(curSec - 1) || 0);

  const snapshot: ActiveSessionSnapshot[] = [];
  for (const s of sessions.values()) {
    const room = s.roomId ? rooms.get(s.roomId) : null;
    snapshot.push({
      sessionHash: s.sessionHash,
      region: s.region,
      status: s.status,
      connectedAt: s.connectedAt,
      messageCount: s.messageCount,
      sharedInterestsCount: room ? room.sharedInterests.length : 0,
    });
  }

  res.json({
    onlineCount: sessions.size,
    activeChats: rooms.size,
    queuedCount: queue.length,
    messagesLastSecond,
    messagesLastMinute: recentMessageTimes.length,
    messagesToday,
    visitsToday,
    chatsToday,
    peakOnlineToday,
    blockedLinksToday,
    totalMessagesAllTime: persistedTelemetry.totalMessagesAllTime,
    totalVisitsAllTime: persistedTelemetry.totalVisitsAllTime,
    totalChatsAllTime: persistedTelemetry.totalChatsAllTime,
    totalBlockedLinksAllTime: persistedTelemetry.totalBlockedLinksAllTime,
    peakOnlineAllTime: persistedTelemetry.peakOnlineAllTime,
    dailyHistory: buildDailyHistory(),
    uptimeSeconds: Math.floor((now - startedAt) / 1000),
    sessions: snapshot,
    bannedCountInMemory: bannedHashes.size,
    recentTraffic: buildRecentTraffic(now),
  });
});

// Merge higher persisted Firestore all-time/daily counters into RAM after a fresh deploy
app.post('/api/admin/hydrate-stats', requireAdmin, (req: AuthedRequest, res: Response) => {
  const body = req.body as Partial<PersistedTelemetry> | undefined;
  if (!body || typeof body !== 'object') {
    res.status(400).json({ error: 'Stats payload required.' });
    return;
  }
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);
  persistedTelemetry.totalMessagesAllTime = Math.max(
    persistedTelemetry.totalMessagesAllTime,
    num(body.totalMessagesAllTime),
  );
  persistedTelemetry.totalVisitsAllTime = Math.max(
    persistedTelemetry.totalVisitsAllTime,
    num(body.totalVisitsAllTime),
  );
  persistedTelemetry.totalChatsAllTime = Math.max(
    persistedTelemetry.totalChatsAllTime,
    num(body.totalChatsAllTime),
  );
  persistedTelemetry.totalBlockedLinksAllTime = Math.max(
    persistedTelemetry.totalBlockedLinksAllTime,
    num(body.totalBlockedLinksAllTime),
  );
  persistedTelemetry.peakOnlineAllTime = Math.max(
    persistedTelemetry.peakOnlineAllTime,
    num(body.peakOnlineAllTime),
  );

  if (body.days && typeof body.days === 'object') {
    for (const [dateKey, point] of Object.entries(body.days)) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || !point || typeof point !== 'object') continue;
      const cur = ensureDayEntry(dateKey);
      cur.messages = Math.max(cur.messages, num(point.messages));
      cur.visits = Math.max(cur.visits, num(point.visits));
      cur.chats = Math.max(cur.chats, num(point.chats));
      cur.blockedLinks = Math.max(cur.blockedLinks, num(point.blockedLinks));
      cur.peakOnline = Math.max(cur.peakOnline, num(point.peakOnline));
      if (dateKey === telemetryDayKey) {
        messagesToday = cur.messages;
        visitsToday = cur.visits;
        chatsToday = cur.chats;
        blockedLinksToday = cur.blockedLinks;
        peakOnlineToday = cur.peakOnline;
      }
    }
  }
  scheduleTelemetrySave();
  res.json({ ok: true });
});

app.post('/api/admin/kick', requireAdmin, (req: AuthedRequest, res: Response) => {
  const targetHash = typeof req.body?.sessionHash === 'string' ? req.body.sessionHash.trim() : '';
  if (!targetHash) {
    res.status(400).json({ error: 'sessionHash is required.' });
    return;
  }
  const target = sessions.get(targetHash);
  if (!target) {
    res.json({ kicked: false, message: 'Session is not currently connected.' });
    return;
  }
  removeFromQueue(targetHash);
  closeRoom(targetHash, false);
  sendJson(target.ws, { type: 'kicked', message: 'You were disconnected by a moderator.' });
  target.ws.close(1000, 'kicked');
  sessions.delete(targetHash);
  broadcastStats();
  res.json({ kicked: true });
});

app.post('/api/admin/sync-bans', requireAdmin, (req: AuthedRequest, res: Response) => {
  const hashes = Array.isArray(req.body?.sessionHashes) ? req.body.sessionHashes : [];
  bannedHashes.clear();
  for (const h of hashes) {
    if (typeof h === 'string' && h.length >= 4 && h.length <= 64) {
      bannedHashes.add(h);
      const active = sessions.get(h);
      if (active) {
        removeFromQueue(h);
        closeRoom(h, false);
        sendJson(active.ws, { type: 'banned' });
      }
    }
  }
  broadcastStats();
  res.json({ synced: bannedHashes.size });
});

app.post('/api/admin/sync-settings', requireAdmin, (req: AuthedRequest, res: Response) => {
  const incoming = req.body?.settings as Partial<PlatformSettings> | undefined;
  if (!incoming || typeof incoming !== 'object') {
    res.status(400).json({ error: 'settings payload is required.' });
    return;
  }
  runtimeSettings = {
    siteOnline:
      typeof incoming.siteOnline === 'boolean' ? incoming.siteOnline : runtimeSettings.siteOnline,
    chatEnabled:
      typeof incoming.chatEnabled === 'boolean' ? incoming.chatEnabled : runtimeSettings.chatEnabled,
    maintenanceMode: Boolean(incoming.maintenanceMode),
    maintenanceMessage:
      typeof incoming.maintenanceMessage === 'string'
        ? incoming.maintenanceMessage.slice(0, VALIDATION_LIMITS.maintenanceMessageMaxLength)
        : runtimeSettings.maintenanceMessage,
    bangladeshEnabled:
      typeof incoming.bangladeshEnabled === 'boolean'
        ? incoming.bangladeshEnabled
        : runtimeSettings.bangladeshEnabled,
    worldwideEnabled:
      typeof incoming.worldwideEnabled === 'boolean'
        ? incoming.worldwideEnabled
        : runtimeSettings.worldwideEnabled,
    reactionsEnabled:
      typeof incoming.reactionsEnabled === 'boolean'
        ? incoming.reactionsEnabled
        : runtimeSettings.reactionsEnabled,
    repliesEnabled:
      typeof incoming.repliesEnabled === 'boolean'
        ? incoming.repliesEnabled
        : runtimeSettings.repliesEnabled,
    readReceiptsEnabled:
      typeof incoming.readReceiptsEnabled === 'boolean'
        ? incoming.readReceiptsEnabled
        : runtimeSettings.readReceiptsEnabled,
    typingIndicatorEnabled:
      typeof incoming.typingIndicatorEnabled === 'boolean'
        ? incoming.typingIndicatorEnabled
        : runtimeSettings.typingIndicatorEnabled,
    voicePttEnabled:
      typeof incoming.voicePttEnabled === 'boolean'
        ? incoming.voicePttEnabled
        : runtimeSettings.voicePttEnabled,
    linkBlockerEnabled:
      typeof incoming.linkBlockerEnabled === 'boolean'
        ? incoming.linkBlockerEnabled
        : runtimeSettings.linkBlockerEnabled,
    reportingEnabled:
      typeof incoming.reportingEnabled === 'boolean'
        ? incoming.reportingEnabled
        : runtimeSettings.reportingEnabled,
    swarmEffectsEnabled:
      typeof incoming.swarmEffectsEnabled === 'boolean'
        ? incoming.swarmEffectsEnabled
        : runtimeSettings.swarmEffectsEnabled,
    soundEffectsEnabled:
      typeof incoming.soundEffectsEnabled === 'boolean'
        ? incoming.soundEffectsEnabled
        : runtimeSettings.soundEffectsEnabled,
    languageSwitcherEnabled:
      typeof incoming.languageSwitcherEnabled === 'boolean'
        ? incoming.languageSwitcherEnabled
        : runtimeSettings.languageSwitcherEnabled,
    announcementEnabled: Boolean(incoming.announcementEnabled),
    announcementText:
      typeof incoming.announcementText === 'string'
        ? incoming.announcementText.slice(0, VALIDATION_LIMITS.announcementMaxLength)
        : runtimeSettings.announcementText,
    requireAgeGate: Boolean(incoming.requireAgeGate),
    profanityFilterEnabled: Boolean(incoming.profanityFilterEnabled),
    blockedWords: Array.isArray(incoming.blockedWords)
      ? incoming.blockedWords
          .filter((w): w is string => typeof w === 'string')
          .map((w) => w.trim().toLowerCase())
          .filter(Boolean)
          .slice(0, VALIDATION_LIMITS.blockedWordsMaxItems)
      : runtimeSettings.blockedWords,
    maxMessagesPerMinute:
      typeof incoming.maxMessagesPerMinute === 'number'
        ? Math.min(60, Math.max(5, Math.round(incoming.maxMessagesPerMinute)))
        : runtimeSettings.maxMessagesPerMinute,
    defaultRegion: incoming.defaultRegion === 'worldwide' ? 'worldwide' : 'bangladesh',
    updatedBy: req.adminUser?.email || PRIMARY_ADMIN_EMAIL,
  };
  // Gracefully kick waiting users from any region that was just turned off
  for (const hash of [...queue]) {
    const s = sessions.get(hash);
    if (!s) continue;
    if (
      !runtimeSettings.siteOnline ||
      !runtimeSettings.chatEnabled ||
      runtimeSettings.maintenanceMode ||
      (s.region === 'bangladesh' && !runtimeSettings.bangladeshEnabled) ||
      (s.region === 'worldwide' && !runtimeSettings.worldwideEnabled)
    ) {
      removeFromQueue(hash);
      s.status = 'idle';
      s.queuedAt = null;
      sendJson(s.ws, {
        type: 'maintenance',
        message: runtimeSettings.maintenanceMessage,
      });
    }
  }
  broadcastSettings();
  broadcastStats();
  res.json({ ok: true });
});

app.post('/api/admin/sync-admins', requireAdmin, (req: AuthedRequest, res: Response) => {
  const emails = Array.isArray(req.body?.emails) ? req.body.emails : [];
  authorizedAdminEmails.clear();
  authorizedAdminEmails.add(PRIMARY_ADMIN_EMAIL.toLowerCase());
  for (const e of emails) {
    if (typeof e === 'string' && e.includes('@')) {
      authorizedAdminEmails.add(e.trim().toLowerCase());
    }
  }
  res.json({ synced: authorizedAdminEmails.size });
});

app.post('/api/admin/broadcast', requireAdmin, (req: AuthedRequest, res: Response) => {
  const message =
    typeof req.body?.message === 'string'
      ? req.body.message.trim().slice(0, VALIDATION_LIMITS.announcementMaxLength)
      : '';
  if (!message) {
    res.status(400).json({ error: 'Broadcast message is required.' });
    return;
  }
  for (const session of sessions.values()) {
    sendJson(session.ws, { type: 'system_broadcast', message });
  }
  res.json({ deliveredTo: sessions.size });
});

app.get('/api/live-post', (_req: Request, res: Response) => {
  res.json({ post: runtimeLivePost });
});

app.post('/api/admin/live-post', requireAdmin, (req: AuthedRequest, res: Response) => {
  const incoming = (req.body?.post || {}) as Partial<LivePost>;
  const rawImage = typeof incoming.imageUrl === 'string' ? incoming.imageUrl.trim() : '';
  if (rawImage && !isSafeImageUrl(rawImage)) {
    res.status(400).json({ error: 'Invalid or oversized image URL/data.' });
    return;
  }
  const title = typeof incoming.title === 'string' ? incoming.title.trim().slice(0, 100) : '';
  const caption = typeof incoming.caption === 'string' ? incoming.caption.trim().slice(0, 280) : '';
  const enabled = Boolean(incoming.enabled);
  const nowIso = new Date().toISOString();
  const nextId =
    typeof incoming.id === 'string' && incoming.id.trim()
      ? incoming.id.trim().slice(0, 80)
      : `lp_${Date.now().toString(36)}`;

  runtimeLivePost = {
    id: nextId,
    enabled,
    title,
    caption,
    imageUrl: rawImage,
    updatedBy: req.adminUser?.email || PRIMARY_ADMIN_EMAIL,
    updatedAt: nowIso,
  };
  savePersistedLivePost(runtimeLivePost);

  for (const session of sessions.values()) {
    sendJson(session.ws, { type: 'live_post', post: runtimeLivePost });
  }
  res.json({ ok: true, deliveredTo: sessions.size, post: runtimeLivePost });
});

// Public WebRTC ICE server config (returns free STUN servers + optional env-configured TURN server)
app.get('/api/rtc-config', (_req: Request, res: Response) => {
  const iceServers: Array<{ urls: string | string[]; username?: string; credential?: string }> = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ];

  const turnUrlsRaw = (process.env.TURN_URLS || '').trim();
  const turnUsername = (process.env.TURN_USERNAME || '').trim();
  const turnCredential = (process.env.TURN_CREDENTIAL || '').trim();
  if (turnUrlsRaw) {
    const urls = turnUrlsRaw
      .split(',')
      .map((u) => u.trim())
      .filter(Boolean);
    if (urls.length > 0) {
      iceServers.push({
        urls,
        ...(turnUsername ? { username: turnUsername } : {}),
        ...(turnCredential ? { credential: turnCredential } : {}),
      });
    }
  }

  res.json({ iceServers });
});

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

async function start(): Promise<void> {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`SCUC.Random.MC server running on http://localhost:${PORT}`);
  });
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

export type Region = 'bangladesh' | 'worldwide';

export type Language = 'en' | 'bn';

export type ReportReason =
  | 'harassment'
  | 'spam'
  | 'inappropriate'
  | 'underage'
  | 'personal_info'
  | 'other';

export type ReportStatus = 'pending' | 'reviewed' | 'action_taken' | 'dismissed';

export type BanDuration = '24h' | '7d' | '30d' | 'permanent';

export type AdminRole = 'owner' | 'moderator';

export type ModerationAction =
  | 'report_reviewed'
  | 'report_dismissed'
  | 'report_action_taken'
  | 'user_banned'
  | 'user_unbanned'
  | 'user_kicked'
  | 'settings_updated'
  | 'admin_added'
  | 'admin_removed';

export interface TranscriptMessage {
  sender: 'stranger' | 'reporter' | 'system';
  text: string;
  timestamp: string;
}

export interface SafetyReport {
  id?: string;
  roomId: string;
  reportedSessionHash: string;
  reporterSessionHash: string;
  region: Region;
  reason: ReportReason;
  note: string;
  transcript: TranscriptMessage[];
  status: ReportStatus;
  resolvedBy?: string;
  resolutionNote?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
  expiresAt?: unknown;
}

export interface BannedSession {
  id?: string;
  sessionHash: string;
  reason: string;
  duration: BanDuration;
  active: boolean;
  bannedBy: string;
  sourceReportId?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PlatformSettings {
  siteOnline: boolean;
  chatEnabled: boolean;
  maintenanceMode: boolean;
  maintenanceMessage: string;
  bangladeshEnabled: boolean;
  worldwideEnabled: boolean;
  reactionsEnabled: boolean;
  repliesEnabled: boolean;
  readReceiptsEnabled: boolean;
  typingIndicatorEnabled: boolean;
  voicePttEnabled: boolean;
  linkBlockerEnabled: boolean;
  reportingEnabled: boolean;
  swarmEffectsEnabled: boolean;
  soundEffectsEnabled: boolean;
  languageSwitcherEnabled: boolean;
  announcementEnabled: boolean;
  announcementText: string;
  requireAgeGate: boolean;
  profanityFilterEnabled: boolean;
  blockedWords: string[];
  maxMessagesPerMinute: number;
  defaultRegion: Region;
  updatedBy: string;
  updatedAt?: unknown;
}

export interface LivePost {
  id: string;
  enabled: boolean;
  title: string;
  caption: string;
  imageUrl: string;
  updatedBy: string;
  updatedAt: string;
}

export interface ModerationLog {
  id?: string;
  adminUid: string;
  adminEmail: string;
  action: ModerationAction;
  target: string;
  details: string;
  createdAt?: unknown;
}

export interface AdminUser {
  id?: string;
  uid?: string;
  email: string;
  displayName: string;
  role: AdminRole;
  addedBy: string;
  createdAt?: unknown;
  source?: 'uid' | 'email';
}

export interface ActiveSessionSnapshot {
  sessionHash: string;
  region: Region;
  status: 'idle' | 'queued' | 'chatting';
  connectedAt: number;
  messageCount: number;
  sharedInterestsCount: number;
}

export interface TrafficPoint {
  label: string;
  messages: number;
}

export interface DailyTelemetryPoint {
  date: string;
  messages: number;
  visits: number;
  chats: number;
  blockedLinks: number;
  peakOnline: number;
}

export interface AdminOverviewResponse {
  onlineCount: number;
  activeChats: number;
  queuedCount: number;
  messagesLastSecond: number;
  messagesLastMinute: number;
  messagesToday: number;
  visitsToday: number;
  chatsToday: number;
  peakOnlineToday: number;
  blockedLinksToday: number;
  totalMessagesAllTime: number;
  totalVisitsAllTime: number;
  totalChatsAllTime: number;
  totalBlockedLinksAllTime: number;
  peakOnlineAllTime: number;
  dailyHistory: DailyTelemetryPoint[];
  uptimeSeconds: number;
  sessions: ActiveSessionSnapshot[];
  bannedCountInMemory: number;
  recentTraffic: TrafficPoint[];
}

export interface ReplyPreview {
  id: string;
  sender: 'me' | 'stranger';
  text: string;
}

export interface ChatMessage {
  id: string;
  sender: 'me' | 'stranger' | 'system';
  text: string;
  timestamp: string;
  filtered?: boolean;
  replyTo?: ReplyPreview;
  myReaction?: string | null;
  strangerReaction?: string | null;
  seen?: boolean;
  kind?: 'text' | 'voice';
  voiceDurationSec?: number;
  voiceMimeType?: string;
  voiceExpired?: boolean;
}

export const REACTION_EMOJIS = ['❤️', '😂', '👍', '😮', '😢', '🔥'] as const;

const LINK_PROTOCOL_REGEX = /(?:https?:\/\/|ftp:\/\/|www\.)\S+/i;
const LINK_SHORTENER_REGEX =
  /(?:^|[\s,(])(?:t\.me|wa\.me|fb\.com|fb\.watch|m\.me|bit\.ly|youtu\.be|tinyurl\.com|discord\.gg|telegram\.me|goo\.gl|is\.gd|cutt\.ly|rb\.gy|rebrand\.ly)(?:\/\S*|\b)/i;
const LINK_DOMAIN_REGEX =
  /(?:^|[\s,(])(?:[a-z0-9-]+\.)+(?:com|net|org|bd|edu|gov|io|co|me|ly|gg|tv|xyz|info|biz|app|dev|site|online|shop|vip|link|click|club|top|live|cc|pro|tech|store|blog|news|uk|us|in|pk|sa|ae|de|fr|ca|au)(?:\/\S*|(?=$|[\s).,!?:;]))/i;

export function containsBlockedLink(text: string): boolean {
  const normalized = text.replace(/[\u200B-\u200D\uFEFF]/g, '');
  if (LINK_PROTOCOL_REGEX.test(normalized)) return true;
  if (LINK_SHORTENER_REGEX.test(normalized)) return true;
  if (LINK_DOMAIN_REGEX.test(normalized)) return true;
  return false;
}

export const PRIMARY_ADMIN_EMAIL = 'joynalabeedin519@gmail.com';

export const DEFAULT_PLATFORM_SETTINGS: PlatformSettings = {
  siteOnline: true,
  chatEnabled: true,
  maintenanceMode: false,
  maintenanceMessage:
    'SCUC.Random.MC is briefly paused for safety updates. Please check back in a few minutes.',
  bangladeshEnabled: true,
  worldwideEnabled: true,
  reactionsEnabled: true,
  repliesEnabled: true,
  readReceiptsEnabled: true,
  typingIndicatorEnabled: true,
  voicePttEnabled: true,
  linkBlockerEnabled: true,
  reportingEnabled: true,
  swarmEffectsEnabled: true,
  soundEffectsEnabled: true,
  languageSwitcherEnabled: true,
  announcementEnabled: false,
  announcementText: '',
  requireAgeGate: true,
  profanityFilterEnabled: true,
  blockedWords: ['scamlink', 'phishing', 'otp', 'bkashpin'],
  maxMessagesPerMinute: 25,
  defaultRegion: 'bangladesh',
  updatedBy: PRIMARY_ADMIN_EMAIL,
};

export const DEFAULT_LIVE_POST: LivePost = {
  id: '',
  enabled: false,
  title: '',
  caption: '',
  imageUrl: '',
  updatedBy: PRIMARY_ADMIN_EMAIL,
  updatedAt: '',
};

export function isSafeImageUrl(url: string): boolean {
  if (!url) return true;
  const trimmed = url.trim();
  if (trimmed.length > 600_000) return false;
  if (/^https?:\/\//i.test(trimmed)) return true;
  if (/^data:image\/(jpeg|jpg|png|webp|gif);base64,[a-zA-Z0-9+/=]+$/i.test(trimmed)) return true;
  return false;
}

export const REPORT_RETENTION_DAYS = 5;
export const REPORT_RETENTION_MS = REPORT_RETENTION_DAYS * 24 * 60 * 60 * 1000;

export const VALIDATION_LIMITS = {
  idMaxLength: 128,
  sessionHashMaxLength: 64,
  reportNoteMaxLength: 500,
  transcriptMaxItems: 40,
  messageMaxLength: 1000,
  interestMaxCount: 5,
  interestMaxLength: 24,
  banReasonMaxLength: 300,
  maintenanceMessageMaxLength: 280,
  announcementMaxLength: 240,
  blockedWordsMaxItems: 50,
  logDetailsMaxLength: 400,
} as const;

export const REPORT_REASON_LABELS: Record<ReportReason, string> = {
  harassment: 'Harassment or bullying',
  spam: 'Spam, scam, or ads',
  inappropriate: 'Explicit or inappropriate content',
  underage: 'Suspected underage user (<18)',
  personal_info: 'Sharing personal information',
  other: 'Other safety violation',
};

export const ID_PATTERN = /^[a-zA-Z0-9_-]+$/;

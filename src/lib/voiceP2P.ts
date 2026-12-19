// Pure in-memory WebRTC DataChannel voice note utilities.
// ZERO persistent storage: no Firebase Storage, Firestore, IndexedDB, localStorage, or Cache API.

export const VOICE_CHUNK_BYTES = 16 * 1024; // 16 KB raw ArrayBuffer chunks (safe under DataChannel limits)
export const MAX_VOICE_SECONDS = 30;
export const MAX_VOICE_BYTES = 1_200_000; // 1.2 MB safety cap per 30s clip in RAM
export const MAX_EPHEMERAL_VOICE_BUBBLES = 2;
export const VOICE_CHANNEL_LABEL = 'ephemeral-voice';

/**
 * WebRTC ICE server configuration.
 * Uses free public STUN servers for direct peer-to-peer connectivity.
 *
 * NOTE for strict mobile-data / symmetric NAT networks:
 * Add a TURN relay server below so peers behind carrier-grade NAT can connect reliably.
 * Example:
 * {
 *   urls: [
 *     'turn:turn.yourdomain.com:3478?transport=udp',
 *     'turns:turn.yourdomain.com:5349?transport=tcp',
 *   ],
 *   username: 'YOUR_TURN_USERNAME',
 *   credential: 'YOUR_TURN_PASSWORD',
 * }
 */
export const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
  // Plug your TURN server entry here for strict mobile NATs (see comment above).
];

export interface VoiceChunkHeader {
  messageId: string;
  mimeType: string;
  chunkIndex: number;
  totalChunks: number;
  durationSec: number;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export function normalizeAudioMimeType(rawMime: string): string {
  const cleaned = (rawMime || '').trim().toLowerCase();
  if (!cleaned) return 'audio/webm';
  // Keep valid audio MIME types (with optional codecs) under safe length
  if (cleaned.startsWith('audio/') && cleaned.length <= 80) {
    return cleaned;
  }
  return 'audio/webm';
}

export function getBaseAudioMime(rawMime: string): string {
  const normalized = normalizeAudioMimeType(rawMime);
  const base = normalized.split(';')[0]?.trim();
  return base && base.startsWith('audio/') ? base : 'audio/webm';
}

export function pickSupportedAudioMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4;codecs=mp4a.40.2',
    'audio/mp4',
    'audio/ogg;codecs=opus',
    'audio/ogg',
  ];
  for (const mime of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) {
        return mime;
      }
    } catch {
      // Ignore browser quirks on isTypeSupported
    }
  }
  return '';
}

/**
 * Packs a single chunk as:
 * [4-byte uint32 big-endian header length][UTF-8 JSON header][raw ArrayBuffer audio slice]
 */
export function encodeVoiceChunkFrame(
  header: VoiceChunkHeader,
  payload: ArrayBuffer,
): ArrayBuffer {
  const headerBytes = textEncoder.encode(JSON.stringify(header));
  const out = new ArrayBuffer(4 + headerBytes.byteLength + payload.byteLength);
  const view = new DataView(out);
  view.setUint32(0, headerBytes.byteLength, false);
  const bytes = new Uint8Array(out);
  bytes.set(headerBytes, 4);
  bytes.set(new Uint8Array(payload), 4 + headerBytes.byteLength);
  return out;
}

export function decodeVoiceChunkFrame(
  frame: ArrayBuffer,
): { header: VoiceChunkHeader; payload: ArrayBuffer } | null {
  if (frame.byteLength < 8) return null;
  const view = new DataView(frame);
  const headerLen = view.getUint32(0, false);
  if (headerLen === 0 || headerLen > 1024 || 4 + headerLen >= frame.byteLength) {
    return null;
  }
  try {
    const headerBytes = new Uint8Array(frame, 4, headerLen);
    const parsed = JSON.parse(textDecoder.decode(headerBytes)) as Partial<VoiceChunkHeader>;
    if (
      typeof parsed.messageId !== 'string' ||
      !parsed.messageId ||
      parsed.messageId.length > 64 ||
      typeof parsed.mimeType !== 'string' ||
      parsed.mimeType.length > 80 ||
      typeof parsed.chunkIndex !== 'number' ||
      typeof parsed.totalChunks !== 'number' ||
      !Number.isInteger(parsed.chunkIndex) ||
      !Number.isInteger(parsed.totalChunks) ||
      parsed.totalChunks < 1 ||
      parsed.totalChunks > Math.ceil(MAX_VOICE_BYTES / VOICE_CHUNK_BYTES) + 2 ||
      parsed.chunkIndex < 0 ||
      parsed.chunkIndex >= parsed.totalChunks
    ) {
      return null;
    }
    const payload = frame.slice(4 + headerLen);
    if (payload.byteLength > VOICE_CHUNK_BYTES * 2) return null;
    return {
      header: {
        messageId: parsed.messageId,
        mimeType: normalizeAudioMimeType(parsed.mimeType),
        chunkIndex: parsed.chunkIndex,
        totalChunks: parsed.totalChunks,
        durationSec:
          typeof parsed.durationSec === 'number' && Number.isFinite(parsed.durationSec)
            ? Math.min(MAX_VOICE_SECONDS, Math.max(1, Math.round(parsed.durationSec)))
            : 1,
      },
      payload,
    };
  } catch {
    return null;
  }
}

function waitForBufferedAmountLow(dc: RTCDataChannel, targetBytes = 32_768): Promise<void> {
  if (dc.bufferedAmount <= targetBytes || dc.readyState !== 'open') {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    try {
      dc.bufferedAmountLowThreshold = targetBytes;
    } catch {
      // Ignore if unsupported
    }
    const onLow = () => {
      cleanup();
      resolve();
    };
    const onClose = () => {
      cleanup();
      resolve();
    };
    const timer = window.setTimeout(() => {
      cleanup();
      resolve();
    }, 2500);
    const cleanup = () => {
      window.clearTimeout(timer);
      dc.removeEventListener('bufferedamountlow', onLow);
      dc.removeEventListener('close', onClose);
    };
    dc.addEventListener('bufferedamountlow', onLow);
    dc.addEventListener('close', onClose);
  });
}

function delayMs(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

export async function sendVoiceBlobOverDataChannel(
  dc: RTCDataChannel,
  messageId: string,
  blob: Blob,
  durationSec: number,
): Promise<boolean> {
  if (dc.readyState !== 'open') return false;
  if (blob.size === 0 || blob.size > MAX_VOICE_BYTES) return false;

  let fullBuffer: ArrayBuffer;
  try {
    fullBuffer = await blob.arrayBuffer();
  } catch {
    return false;
  }
  if (fullBuffer.byteLength === 0) return false;

  const totalChunks = Math.max(1, Math.ceil(fullBuffer.byteLength / VOICE_CHUNK_BYTES));
  const mimeType = normalizeAudioMimeType(blob.type);
  const safeDuration = Math.min(MAX_VOICE_SECONDS, Math.max(1, Math.round(durationSec)));

  for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex += 1) {
    if (dc.readyState !== 'open') return false;
    if (dc.bufferedAmount > 131_072) {
      await waitForBufferedAmountLow(dc, 32_768);
      if (dc.readyState !== 'open') return false;
    }

    const start = chunkIndex * VOICE_CHUNK_BYTES;
    const end = Math.min(fullBuffer.byteLength, start + VOICE_CHUNK_BYTES);
    const slice = fullBuffer.slice(start, end);
    const frame = encodeVoiceChunkFrame(
      {
        messageId,
        mimeType,
        chunkIndex,
        totalChunks,
        durationSec: safeDuration,
      },
      slice,
    );

    let sent = false;
    for (let attempt = 0; attempt < 3 && !sent; attempt += 1) {
      if (dc.readyState !== 'open') return false;
      try {
        dc.send(frame);
        sent = true;
      } catch {
        // Back off briefly if the mobile SCTP send queue is momentarily full
        await waitForBufferedAmountLow(dc, 16_384);
        await delayMs(40 * (attempt + 1));
      }
    }
    if (!sent) return false;

    // Gentle pacing every 4 chunks keeps mobile WebRTC connections smooth
    if (chunkIndex % 4 === 3 && chunkIndex < totalChunks - 1) {
      await delayMs(4);
    }
  }
  return true;
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    const slice = bytes.subarray(i, Math.min(i + step, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64ToArrayBuffer(b64: string): ArrayBuffer | null {
  try {
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes.buffer;
  } catch {
    return null;
  }
}

/**
 * Ephemeral cross-network relay sender over the active WebSocket connection.
 * Used strictly as a fallback when direct WebRTC DataChannel is blocked by strict NAT/mobile data.
 * ZERO server/client storage: server immediately forwards each chunk to the paired peer socket and discards it.
 */
export async function sendVoiceBlobOverWsRelay(
  ws: WebSocket,
  messageId: string,
  blob: Blob,
  durationSec: number,
): Promise<boolean> {
  if (ws.readyState !== WebSocket.OPEN) return false;
  if (blob.size === 0 || blob.size > MAX_VOICE_BYTES) return false;

  let fullBuffer: ArrayBuffer;
  try {
    fullBuffer = await blob.arrayBuffer();
  } catch {
    return false;
  }
  if (fullBuffer.byteLength === 0) return false;

  const totalChunks = Math.max(1, Math.ceil(fullBuffer.byteLength / VOICE_CHUNK_BYTES));
  const mimeType = normalizeAudioMimeType(blob.type);
  const safeDuration = Math.min(MAX_VOICE_SECONDS, Math.max(1, Math.round(durationSec)));

  for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex += 1) {
    if (ws.readyState !== WebSocket.OPEN) return false;
    const start = chunkIndex * VOICE_CHUNK_BYTES;
    const end = Math.min(fullBuffer.byteLength, start + VOICE_CHUNK_BYTES);
    const slice = fullBuffer.slice(start, end);
    const data = arrayBufferToBase64(slice);

    try {
      ws.send(
        JSON.stringify({
          type: 'voice_chunk',
          messageId,
          mimeType,
          chunkIndex,
          totalChunks,
          durationSec: safeDuration,
          data,
        }),
      );
    } catch {
      return false;
    }

    // Gentle pacing prevents saturating mobile connections and keeps text messages responsive
    if (chunkIndex % 3 === 2 && chunkIndex < totalChunks - 1) {
      await delayMs(8);
    }
  }
  return true;
}

interface PendingAssembly {
  mimeType: string;
  durationSec: number;
  totalChunks: number;
  chunks: Array<ArrayBuffer | undefined>;
  receivedCount: number;
  totalBytes: number;
  startedAt: number;
}

export interface ReassembledVoice {
  messageId: string;
  mimeType: string;
  durationSec: number;
  blob: Blob;
}

export class VoiceChunkAssembler {
  private pending = new Map<string, PendingAssembly>();

  pushFrame(frame: ArrayBuffer): ReassembledVoice | null {
    const decoded = decodeVoiceChunkFrame(frame);
    if (!decoded) return null;
    return this.pushRawChunk(decoded.header, decoded.payload);
  }

  pushRawChunk(header: VoiceChunkHeader, payload: ArrayBuffer): ReassembledVoice | null {
    this.evictStale();
    if (
      !header.messageId ||
      header.totalChunks < 1 ||
      header.totalChunks > Math.ceil(MAX_VOICE_BYTES / VOICE_CHUNK_BYTES) + 2 ||
      header.chunkIndex < 0 ||
      header.chunkIndex >= header.totalChunks ||
      payload.byteLength === 0 ||
      payload.byteLength > VOICE_CHUNK_BYTES * 2
    ) {
      return null;
    }

    let entry = this.pending.get(header.messageId);
    if (!entry) {
      // Prevent unbounded memory growth from incomplete streams
      if (this.pending.size >= 3) {
        const oldestKey = this.pending.keys().next().value;
        if (oldestKey) this.pending.delete(oldestKey);
      }
      entry = {
        mimeType: normalizeAudioMimeType(header.mimeType),
        durationSec: header.durationSec,
        totalChunks: header.totalChunks,
        chunks: new Array<ArrayBuffer | undefined>(header.totalChunks),
        receivedCount: 0,
        totalBytes: 0,
        startedAt: Date.now(),
      };
      this.pending.set(header.messageId, entry);
    }

    if (entry.chunks[header.chunkIndex] === undefined) {
      entry.totalBytes += payload.byteLength;
      if (entry.totalBytes > MAX_VOICE_BYTES) {
        this.pending.delete(header.messageId);
        return null;
      }
      entry.chunks[header.chunkIndex] = payload;
      entry.receivedCount += 1;
    }

    if (entry.receivedCount >= entry.totalChunks) {
      const completeChunks = entry.chunks.filter(
        (c): c is ArrayBuffer => c instanceof ArrayBuffer,
      );
      this.pending.delete(header.messageId);
      if (completeChunks.length !== entry.totalChunks) return null;
      const mimeType = normalizeAudioMimeType(entry.mimeType);
      const blob = new Blob(completeChunks, { type: mimeType });
      return {
        messageId: header.messageId,
        mimeType,
        durationSec: entry.durationSec,
        blob,
      };
    }

    return null;
  }

  private evictStale(): void {
    const now = Date.now();
    for (const [id, entry] of this.pending.entries()) {
      if (now - entry.startedAt > 25_000) {
        this.pending.delete(id);
      }
    }
  }

  clear(): void {
    this.pending.clear();
  }
}

export function formatVoiceDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${rem.toString().padStart(2, '0')}`;
}

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  Flag,
  Mic,
  MicOff,
  Pause,
  Play,
  RefreshCw,
  Reply,
  Send,
  SkipForward,
  SmilePlus,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  REACTION_EMOJIS,
  VALIDATION_LIMITS,
  isSafeImageUrl,
  type ChatMessage,
  type LivePost,
  type Region,
  type ReplyPreview,
} from '../shared/types';
import {
  MAX_VOICE_BYTES,
  MAX_VOICE_SECONDS,
  formatVoiceDuration,
  getBaseAudioMime,
  normalizeAudioMimeType,
  pickSupportedAudioMimeType,
} from '../lib/voiceP2P';
import type { SiteCopy } from '../shared/i18n';
import { ReportModal } from './ReportModal';

export type ChatPhase =
  | 'searching'
  | 'matched'
  | 'ended_by_partner'
  | 'ended_by_me'
  | 'banned'
  | 'maintenance';

export type VoiceLinkState = 'idle' | 'connecting' | 'open' | 'closed' | 'unavailable';

interface ChatWorkspaceProps {
  phase: ChatPhase;
  region: Region;
  messages: ChatMessage[];
  strangerTyping: boolean;
  roomId: string | null;
  partnerHash: string | null;
  sessionHash: string;
  onlineCount: number;
  maintenanceMessage: string;
  rateLimited: boolean;
  linkBlocked: boolean;
  soundEnabled: boolean;
  systemNotice: string | null;
  reactionsEnabled: boolean;
  repliesEnabled: boolean;
  readReceiptsEnabled: boolean;
  typingIndicatorEnabled: boolean;
  reportingEnabled: boolean;
  soundEffectsEnabled: boolean;
  linkBlockerEnabled: boolean;
  voicePttEnabled: boolean;
  livePost: LivePost;
  voiceLinkState: VoiceLinkState;
  wsConnected: boolean;
  voiceMuted: boolean;
  copy: SiteCopy;
  onToggleSound: () => void;
  onToggleVoiceMute: () => void;
  onSendVoiceNote: (blob: Blob, durationSec: number) => Promise<boolean>;
  onGetVoiceBlob: (messageId: string) => Blob | null;
  onRegisterRecorderCleanup: (fn: (() => void) | null) => void;
  onRegisterPlaybackCleanup: (fn: (() => void) | null) => void;
  onSendMessage: (text: string, replyTo?: ReplyPreview) => boolean;
  onReact: (messageId: string, emoji: string) => void;
  onMarkSeen: (lastMessageId: string) => void;
  onTypingChange: (isTyping: boolean) => void;
  onNext: () => void;
  onStop: () => void;
  onBackHome: () => void;
}

export function ChatWorkspace({
  phase,
  region,
  messages,
  strangerTyping,
  roomId,
  partnerHash,
  sessionHash,
  onlineCount,
  maintenanceMessage,
  rateLimited,
  linkBlocked,
  soundEnabled,
  systemNotice,
  reactionsEnabled,
  repliesEnabled,
  readReceiptsEnabled,
  typingIndicatorEnabled,
  reportingEnabled,
  soundEffectsEnabled,
  linkBlockerEnabled,
  voicePttEnabled,
  livePost,
  voiceLinkState,
  wsConnected,
  voiceMuted,
  copy,
  onToggleSound,
  onToggleVoiceMute,
  onSendVoiceNote,
  onGetVoiceBlob,
  onRegisterRecorderCleanup,
  onRegisterPlaybackCleanup,
  onSendMessage,
  onReact,
  onMarkSeen,
  onTypingChange,
  onNext,
  onStop,
  onBackHome,
}: ChatWorkspaceProps) {
  const [draft, setDraft] = useState('');
  const [replyingTo, setReplyingTo] = useState<ReplyPreview | null>(null);
  const [reactPickerFor, setReactPickerFor] = useState<string | null>(null);
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [confirmNext, setConfirmNext] = useState(false);
  const [fullReportOpen, setFullReportOpen] = useState(false);
  const [reportedRoomId, setReportedRoomId] = useState<string | null>(null);
  const [reportingMessage, setReportingMessage] = useState<ChatMessage | null>(null);
  const [reportedMessageIds, setReportedMessageIds] = useState<string[]>([]);
  const [zoomLivePost, setZoomLivePost] = useState(false);
  const [copied, setCopied] = useState(false);
  const [waitSeconds, setWaitSeconds] = useState(0);

  // Ephemeral 30s Push-to-Talk state (pure RAM — ZERO storage)
  const [isRecording, setIsRecording] = useState(false);
  const [isSendingVoice, setIsSendingVoice] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(MAX_VOICE_SECONDS);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const [playingVoiceId, setPlayingVoiceId] = useState<string | null>(null);
  const [playingProgress, setPlayingProgress] = useState(0);
  const [playingElapsed, setPlayingElapsed] = useState(0);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recordedChunksRef = useRef<BlobPart[]>([]);
  const recordStartedAtRef = useRef<number>(0);
  const recordCountdownRef = useRef<number | null>(null);
  const recordAutoStopRef = useRef<number | null>(null);
  const cancelRecordingFlagRef = useRef<boolean>(false);
  const pointerHeldRef = useRef<boolean>(false);
  const isStartingRef = useRef<boolean>(false);
  const voiceAudioElRef = useRef<HTMLAudioElement | null>(null);
  const activeVoiceUrlRef = useRef<string | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const audioSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const playProgressTimerRef = useRef<number | null>(null);
  const playSessionIdRef = useRef<number>(0);
  const voiceNoticeTimerRef = useRef<number | null>(null);
  const voiceLinkStateRef = useRef<VoiceLinkState>(voiceLinkState);
  voiceLinkStateRef.current = voiceLinkState;
  const wsConnectedRef = useRef<boolean>(wsConnected);
  wsConnectedRef.current = wsConnected;
  const canSendVoice = voicePttEnabled && phase === 'matched' && (voiceLinkState === 'open' || wsConnected);

  function showVoiceNotice(msg: string) {
    setVoiceNotice(msg);
    if (voiceNoticeTimerRef.current) window.clearTimeout(voiceNoticeTimerRef.current);
    voiceNoticeTimerRef.current = window.setTimeout(() => setVoiceNotice(null), 3400);
  }

  function stopStreamTracks(stream: MediaStream | null) {
    if (!stream) return;
    stream.getTracks().forEach((t) => {
      try {
        t.stop();
      } catch {
        // Ignore already-stopped track errors
      }
    });
  }

  function clearRecordTimers() {
    if (recordCountdownRef.current) {
      window.clearInterval(recordCountdownRef.current);
      recordCountdownRef.current = null;
    }
    if (recordAutoStopRef.current) {
      window.clearTimeout(recordAutoStopRef.current);
      recordAutoStopRef.current = null;
    }
  }

  function revokeActiveVoiceUrl() {
    if (activeVoiceUrlRef.current) {
      URL.revokeObjectURL(activeVoiceUrlRef.current);
      activeVoiceUrlRef.current = null;
    }
  }

  function forceStopPlayback() {
    playSessionIdRef.current += 1;
    if (playProgressTimerRef.current) {
      window.clearInterval(playProgressTimerRef.current);
      playProgressTimerRef.current = null;
    }
    const audioEl = voiceAudioElRef.current;
    if (audioEl) {
      try {
        audioEl.pause();
        audioEl.onended = null;
        audioEl.onerror = null;
        audioEl.ontimeupdate = null;
        audioEl.removeAttribute('src');
        audioEl.load();
      } catch {
        // Ignore audio teardown errors
      }
    }
    if (audioSourceRef.current) {
      try {
        audioSourceRef.current.onended = null;
        audioSourceRef.current.stop();
        audioSourceRef.current.disconnect();
      } catch {
        // Ignore already-stopped source errors
      }
      audioSourceRef.current = null;
    }
    revokeActiveVoiceUrl();
    setPlayingVoiceId(null);
    setPlayingProgress(0);
    setPlayingElapsed(0);
  }

  function forceCancelRecording() {
    pointerHeldRef.current = false;
    isStartingRef.current = false;
    cancelRecordingFlagRef.current = true;
    clearRecordTimers();
    const rec = mediaRecorderRef.current;
    mediaRecorderRef.current = null;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {
        // Ignore stop errors
      }
    }
    stopStreamTracks(mediaStreamRef.current);
    mediaStreamRef.current = null;
    recordedChunksRef.current = [];
    setIsRecording(false);
    setSecondsLeft(MAX_VOICE_SECONDS);
  }

  // Register cleanup hooks so App teardown (Skip/Stop/Leave/Disconnect/Unload) always kills mic + revokes Object URLs
  useEffect(() => {
    onRegisterRecorderCleanup(() => forceCancelRecording());
    onRegisterPlaybackCleanup(() => forceStopPlayback());
    return () => {
      onRegisterRecorderCleanup(null);
      onRegisterPlaybackCleanup(null);
      forceCancelRecording();
      forceStopPlayback();
      if (audioCtxRef.current) {
        void audioCtxRef.current.close().catch(() => undefined);
        audioCtxRef.current = null;
      }
      if (voiceNoticeTimerRef.current) window.clearTimeout(voiceNoticeTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onRegisterRecorderCleanup, onRegisterPlaybackCleanup]);

  // Also stop playback/recording if room changes or ends
  useEffect(() => {
    if (phase !== 'matched') {
      forceCancelRecording();
      forceStopPlayback();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, roomId]);

  // Stop recording/playback immediately if admin disables Push-to-Talk
  useEffect(() => {
    if (!voicePttEnabled) {
      forceCancelRecording();
      forceStopPlayback();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voicePttEnabled]);

  async function startPttRecording() {
    if (!voicePttEnabled) {
      showVoiceNotice('Voice chat is turned off by admin.');
      return;
    }
    if (phase !== 'matched' || isSendingVoice) return;
    if (isStartingRef.current || mediaRecorderRef.current) return;
    if (voiceLinkStateRef.current !== 'open' && !wsConnectedRef.current) {
      showVoiceNotice('Peer not connected for live voice');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      showVoiceNotice('Voice recording is not supported in this browser.');
      return;
    }

    setVoiceNotice(null);
    cancelRecordingFlagRef.current = false;
    recordedChunksRef.current = [];
    isStartingRef.current = true;

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch {
        isStartingRef.current = false;
        showVoiceNotice('Microphone permission denied.');
        return;
      }
    }

    isStartingRef.current = false;

    // If user already released or disconnected while awaiting mic permission
    if (
      cancelRecordingFlagRef.current ||
      (voiceLinkStateRef.current !== 'open' && !wsConnectedRef.current)
    ) {
      stopStreamTracks(stream);
      return;
    }
    if (!pointerHeldRef.current) {
      stopStreamTracks(stream);
      showVoiceNotice('Hold the mic button to record voice.');
      return;
    }

    mediaStreamRef.current = stream;
    const preferredMime = pickSupportedAudioMimeType();
    let recorder: MediaRecorder | null = null;
    if (preferredMime) {
      try {
        recorder = new MediaRecorder(stream, {
          mimeType: preferredMime,
          audioBitsPerSecond: 24_000,
        });
      } catch {
        try {
          recorder = new MediaRecorder(stream, { mimeType: preferredMime });
        } catch {
          recorder = null;
        }
      }
    }
    if (!recorder) {
      try {
        recorder = new MediaRecorder(stream);
      } catch {
        stopStreamTracks(stream);
        mediaStreamRef.current = null;
        showVoiceNotice('Could not start microphone recorder.');
        return;
      }
    }

    mediaRecorderRef.current = recorder;
    recordStartedAtRef.current = Date.now();
    setSecondsLeft(MAX_VOICE_SECONDS);
    setIsRecording(true);

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        recordedChunksRef.current.push(ev.data);
      }
    };

    recorder.onstop = () => {
      clearRecordTimers();
      // ALWAYS stop microphone tracks immediately so browser mic indicator turns off
      stopStreamTracks(stream);
      if (mediaStreamRef.current === stream) mediaStreamRef.current = null;
      if (mediaRecorderRef.current === recorder) mediaRecorderRef.current = null;

      const chunks = recordedChunksRef.current;
      recordedChunksRef.current = [];
      const wasCanceled = cancelRecordingFlagRef.current;
      const elapsedSec = Math.min(
        MAX_VOICE_SECONDS,
        (Date.now() - recordStartedAtRef.current) / 1000,
      );

      setIsRecording(false);
      setSecondsLeft(MAX_VOICE_SECONDS);

      if (wasCanceled) return;
      if (elapsedSec < 0.35 || chunks.length === 0) {
        showVoiceNotice('Hold the mic button a little longer to send.');
        return;
      }

      if (voiceLinkStateRef.current !== 'open' && !wsConnectedRef.current) {
        showVoiceNotice('Peer not connected for live voice');
        return;
      }

      const firstChunkType = chunks[0] instanceof Blob ? chunks[0].type : '';
      const finalMime = normalizeAudioMimeType(
        recorder.mimeType || preferredMime || firstChunkType || 'audio/webm',
      );
      const blob = new Blob(chunks, { type: finalMime });
      if (blob.size === 0) {
        showVoiceNotice('No audio captured. Please try again.');
        return;
      }
      if (blob.size > MAX_VOICE_BYTES) {
        showVoiceNotice('Voice clip too large for direct transfer.');
        return;
      }

      setIsSendingVoice(true);
      void onSendVoiceNote(blob, Math.max(1, Math.round(elapsedSec)))
        .then((ok) => {
          if (!ok) showVoiceNotice('Peer not connected for live voice');
        })
        .catch(() => {
          showVoiceNotice('Could not send voice note. Try again.');
        })
        .finally(() => {
          setIsSendingVoice(false);
        });
    };

    try {
      // Single clean container with no tiny timeslice produces valid headers across Chrome & Safari
      recorder.start();
    } catch {
      stopStreamTracks(stream);
      mediaStreamRef.current = null;
      mediaRecorderRef.current = null;
      setIsRecording(false);
      showVoiceNotice('Could not start recording.');
      return;
    }

    recordCountdownRef.current = window.setInterval(() => {
      const elapsed = Math.floor((Date.now() - recordStartedAtRef.current) / 1000);
      const remaining = Math.max(0, MAX_VOICE_SECONDS - elapsed);
      setSecondsLeft(remaining);
    }, 200);

    // Strict 30-second max: auto-stop and send
    recordAutoStopRef.current = window.setTimeout(() => {
      stopPttAndSend();
    }, MAX_VOICE_SECONDS * 1000);
  }

  function stopPttAndSend() {
    pointerHeldRef.current = false;
    clearRecordTimers();
    const rec = mediaRecorderRef.current;
    if (!rec) {
      if (isStartingRef.current) {
        // Still waiting on getUserMedia; let startPttRecording abort cleanly on arrival
        return;
      }
      cancelRecordingFlagRef.current = true;
      stopStreamTracks(mediaStreamRef.current);
      mediaStreamRef.current = null;
      setIsRecording(false);
      setSecondsLeft(MAX_VOICE_SECONDS);
      return;
    }
    if (rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {
        stopStreamTracks(mediaStreamRef.current);
        mediaStreamRef.current = null;
        mediaRecorderRef.current = null;
        setIsRecording(false);
      }
    }
  }

  function playViaHtmlAudio(candidateBlob: Blob, sessionId: number, durationHint: number): Promise<boolean> {
    const audioEl = voiceAudioElRef.current;
    if (!audioEl) return Promise.resolve(false);

    return new Promise<boolean>((resolve) => {
      if (playSessionIdRef.current !== sessionId) {
        resolve(false);
        return;
      }

      revokeActiveVoiceUrl();
      const url = URL.createObjectURL(candidateBlob);
      activeVoiceUrlRef.current = url;
      let started = false;

      const finish = (ok: boolean) => {
        audioEl.onended = null;
        audioEl.onerror = null;
        audioEl.ontimeupdate = null;
        if (activeVoiceUrlRef.current === url) {
          URL.revokeObjectURL(url);
          activeVoiceUrlRef.current = null;
        }
        if (playSessionIdRef.current === sessionId && (!ok || started)) {
          if (ok || started) {
            setPlayingVoiceId(null);
            setPlayingProgress(0);
            setPlayingElapsed(0);
          }
        }
        resolve(ok);
      };

      audioEl.ontimeupdate = () => {
        if (playSessionIdRef.current !== sessionId) return;
        const total =
          Number.isFinite(audioEl.duration) && audioEl.duration > 0
            ? audioEl.duration
            : Math.max(1, durationHint);
        const cur = audioEl.currentTime || 0;
        setPlayingElapsed(cur);
        setPlayingProgress(Math.min(1, Math.max(0, cur / total)));
      };

      audioEl.onended = () => finish(true);
      audioEl.onerror = () => {
        if (!started) {
          if (activeVoiceUrlRef.current === url) {
            URL.revokeObjectURL(url);
            activeVoiceUrlRef.current = null;
          }
          resolve(false);
        } else {
          finish(false);
        }
      };

      audioEl.src = url;
      audioEl.load();
      audioEl
        .play()
        .then(() => {
          if (playSessionIdRef.current !== sessionId) {
            audioEl.pause();
            if (activeVoiceUrlRef.current === url) {
              URL.revokeObjectURL(url);
              activeVoiceUrlRef.current = null;
            }
            resolve(false);
            return;
          }
          started = true;
          resolve(true);
        })
        .catch(() => {
          audioEl.onended = null;
          audioEl.onerror = null;
          audioEl.ontimeupdate = null;
          if (activeVoiceUrlRef.current === url) {
            URL.revokeObjectURL(url);
            activeVoiceUrlRef.current = null;
          }
          resolve(false);
        });
    });
  }

  async function playViaWebAudioFallback(blob: Blob, sessionId: number): Promise<boolean> {
    try {
      const AudioCtx =
        window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return false;
      if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
        audioCtxRef.current = new AudioCtx();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      const bufferData = await blob.arrayBuffer();
      const decoded = await ctx.decodeAudioData(bufferData.slice(0));
      if (playSessionIdRef.current !== sessionId) return false;

      const source = ctx.createBufferSource();
      source.buffer = decoded;
      source.connect(ctx.destination);
      audioSourceRef.current = source;

      const startedAt = ctx.currentTime;
      const totalDur = Math.max(0.1, decoded.duration);

      playProgressTimerRef.current = window.setInterval(() => {
        if (playSessionIdRef.current !== sessionId) return;
        const elapsed = Math.max(0, ctx.currentTime - startedAt);
        setPlayingElapsed(Math.min(totalDur, elapsed));
        setPlayingProgress(Math.min(1, elapsed / totalDur));
      }, 100);

      source.onended = () => {
        if (playProgressTimerRef.current) {
          window.clearInterval(playProgressTimerRef.current);
          playProgressTimerRef.current = null;
        }
        try {
          source.disconnect();
        } catch {
          // Ignore disconnect errors
        }
        if (audioSourceRef.current === source) {
          audioSourceRef.current = null;
        }
        if (playSessionIdRef.current === sessionId) {
          setPlayingVoiceId(null);
          setPlayingProgress(0);
          setPlayingElapsed(0);
        }
      };

      source.start(0);
      return true;
    } catch {
      return false;
    }
  }

  function handleTogglePlayVoice(msg: ChatMessage) {
    if (msg.voiceExpired) return;
    if (playingVoiceId === msg.id) {
      forceStopPlayback();
      return;
    }
    forceStopPlayback();
    const blob = onGetVoiceBlob(msg.id);
    if (!blob || blob.size === 0) {
      showVoiceNotice('Voice clip already released from memory.');
      return;
    }

    const sessionId = playSessionIdRef.current;
    const durationHint = msg.voiceDurationSec || 1;
    setPlayingVoiceId(msg.id);
    setPlayingProgress(0);
    setPlayingElapsed(0);

    // 1) Try native attached <audio playsInline> with original MIME type
    void (async () => {
      const okPrimary = await playViaHtmlAudio(blob, sessionId, durationHint);
      if (okPrimary || playSessionIdRef.current !== sessionId) return;

      // 2) Retry with base container MIME (strips problematic codec strings on some mobile browsers)
      const baseMime = getBaseAudioMime(blob.type || msg.voiceMimeType || 'audio/webm');
      if (baseMime !== (blob.type || '').toLowerCase()) {
        const altBlob = new Blob([blob], { type: baseMime });
        const okBase = await playViaHtmlAudio(altBlob, sessionId, durationHint);
        if (okBase || playSessionIdRef.current !== sessionId) return;
      }

      // 3) Final fallback: decode directly in RAM via Web Audio API (zero storage)
      const okWebAudio = await playViaWebAudioFallback(blob, sessionId);
      if (okWebAudio || playSessionIdRef.current !== sessionId) return;

      if (playSessionIdRef.current === sessionId) {
        setPlayingVoiceId(null);
        setPlayingProgress(0);
        setPlayingElapsed(0);
        showVoiceNotice('This browser cannot play this voice format.');
      }
    })();
  }

  const listRef = useRef<HTMLDivElement | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const msgRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const typingTimerRef = useRef<number | null>(null);
  const confirmTimerRef = useRef<number | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const shouldAutoScrollRef = useRef<boolean>(true);
  const lastSeenReportedRef = useRef<string | null>(null);

  // Send Messenger-style "Seen" receipt when the latest stranger message is actually visible
  useEffect(() => {
    if (phase !== 'matched' || !readReceiptsEnabled) return;
    const latestStranger = [...messages].reverse().find((m) => m.sender === 'stranger');
    if (!latestStranger) return;

    function reportIfVisible() {
      if (
        document.visibilityState === 'visible' &&
        lastSeenReportedRef.current !== latestStranger!.id
      ) {
        lastSeenReportedRef.current = latestStranger!.id;
        onMarkSeen(latestStranger!.id);
      }
    }

    reportIfVisible();
    document.addEventListener('visibilitychange', reportIfVisible);
    window.addEventListener('focus', reportIfVisible);
    return () => {
      document.removeEventListener('visibilitychange', reportIfVisible);
      window.removeEventListener('focus', reportIfVisible);
    };
  }, [messages, phase, readReceiptsEnabled, onMarkSeen]);

  // Reset seen tracker on room switch
  useEffect(() => {
    lastSeenReportedRef.current = null;
  }, [roomId]);

  function handleListScroll() {
    const el = listRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    shouldAutoScrollRef.current = distanceFromBottom < 120;
  }

  useEffect(() => {
    if (shouldAutoScrollRef.current || strangerTyping) {
      const el = listRef.current;
      if (el) {
        el.scrollTop = el.scrollHeight;
      }
    }
  }, [messages.length, strangerTyping, phase]);

  useEffect(() => {
    setConfirmNext(false);
    setReactPickerFor(null);
    if (phase === 'searching') {
      setWaitSeconds(0);
      const id = window.setInterval(() => setWaitSeconds((s) => s + 1), 1000);
      return () => window.clearInterval(id);
    }
    if (phase === 'matched') {
      shouldAutoScrollRef.current = true;
      inputRef.current?.focus();
    }
  }, [phase]);

  // Clear local draft, reply preview, and report modal state when room changes
  useEffect(() => {
    setDraft('');
    setReplyingTo(null);
    setReactPickerFor(null);
    setFullReportOpen(false);
    setReportingMessage(null);
    setReportedMessageIds([]);
  }, [roomId]);

  useEffect(() => {
    function handleEsc(e: globalThis.KeyboardEvent) {
      if (zoomLivePost) {
        if (e.key === 'Escape') setZoomLivePost(false);
        return;
      }
      if (reportingMessage || fullReportOpen) return;
      if (e.key === 'Escape') {
        if (reactPickerFor) {
          setReactPickerFor(null);
          return;
        }
        if (replyingTo) {
          setReplyingTo(null);
          return;
        }
        if (phase === 'matched') {
          if (confirmNext) {
            setConfirmNext(false);
            if (confirmTimerRef.current) window.clearTimeout(confirmTimerRef.current);
            onNext();
          } else {
            setConfirmNext(true);
            confirmTimerRef.current = window.setTimeout(() => setConfirmNext(false), 3500);
          }
        } else if (phase === 'ended_by_me' || phase === 'ended_by_partner') {
          onNext();
        }
      }
    }
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [phase, confirmNext, onNext, reportingMessage, fullReportOpen, zoomLivePost, replyingTo, reactPickerFor]);

  function handleSend() {
    const trimmed = draft.trim();
    if (!trimmed || phase !== 'matched') return;
    shouldAutoScrollRef.current = true;
    const sent = onSendMessage(trimmed, repliesEnabled && replyingTo ? replyingTo : undefined);
    if (!sent) return;
    setDraft('');
    setReplyingTo(null);
    setReactPickerFor(null);
    if (typingIndicatorEnabled) onTypingChange(false);
    if (typingTimerRef.current) window.clearTimeout(typingTimerRef.current);
    inputRef.current?.focus();
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  }

  function handleInputChange(value: string) {
    setDraft(value.slice(0, VALIDATION_LIMITS.messageMaxLength));
    if (phase !== 'matched' || !typingIndicatorEnabled) return;
    onTypingChange(value.length > 0);
    if (typingTimerRef.current) window.clearTimeout(typingTimerRef.current);
    typingTimerRef.current = window.setTimeout(() => onTypingChange(false), 1800);
  }

  function handleStartReply(msg: ChatMessage) {
    if (msg.sender === 'system' || phase !== 'matched') return;
    setReactPickerFor(null);
    setReplyingTo({
      id: msg.id,
      sender: msg.sender,
      text: msg.text.slice(0, 160),
    });
    inputRef.current?.focus();
  }

  function handlePickReaction(msg: ChatMessage, emoji: string) {
    const next = msg.myReaction === emoji ? '' : emoji;
    onReact(msg.id, next);
    setReactPickerFor(null);
  }

  function scrollToMessage(id: string) {
    const el = msgRefs.current[id];
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setHighlightedId(id);
    window.setTimeout(() => setHighlightedId((cur) => (cur === id ? null : cur)), 1400);
  }

  function handleNextClick() {
    if (phase === 'matched' && !confirmNext) {
      setConfirmNext(true);
      if (confirmTimerRef.current) window.clearTimeout(confirmTimerRef.current);
      confirmTimerRef.current = window.setTimeout(() => setConfirmNext(false), 3500);
      return;
    }
    setConfirmNext(false);
    onNext();
  }

  function handleCopyInvite() {
    void navigator.clipboard?.writeText(window.location.origin);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  function formatTime(iso: string): string {
    try {
      return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch {
      return '';
    }
  }

  const showHeaderReport = Boolean(
    reportingEnabled &&
      roomId &&
      (phase === 'matched' || phase === 'ended_by_partner' || phase === 'ended_by_me'),
  );
  const fullRoomReported = Boolean(roomId && reportedRoomId === roomId);

  const canReportMessages = Boolean(
    reportingEnabled &&
      roomId &&
      (phase === 'matched' || phase === 'ended_by_partner'),
  );

  return (
    <div className="fixed inset-0 h-[100dvh] flex flex-col overflow-hidden bg-[#F7F6FA] dark:bg-[#0B0D14] ambient-canvas text-slate-900 dark:text-slate-100">
      {/* Compact fixed header with safe-area padding so mobile buttons never clip */}
      <header className="shrink-0 bg-white/90 dark:bg-[#0F131E]/90 backdrop-blur pt-[env(safe-area-inset-top)]">
        <div className="h-14 sm:h-16 px-3 sm:px-6 flex items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <button
              type="button"
              onClick={onBackHome}
              className="inline-flex items-center gap-1.5 text-[13px] sm:text-sm font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors min-w-0"
            >
              <ArrowLeft className="w-4 h-4 shrink-0" />
              <span className="font-display font-bold tracking-tight text-slate-900 dark:text-white truncate">
                SCUC.Random.MC
              </span>
            </button>
            <span className="hidden sm:inline text-xs text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap shrink-0">
              · {region === 'bangladesh' ? copy.hero.bangladesh : copy.hero.worldwide} · {onlineCount} {copy.hero.onlineLabel}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {soundEffectsEnabled && (
              <button
                type="button"
                onClick={onToggleSound}
                aria-label={soundEnabled ? copy.chat.soundOn : copy.chat.soundOff}
                className="p-2 sm:px-2.5 sm:py-1.5 rounded-lg bg-slate-100 dark:bg-white/5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-white/10 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
              >
                {soundEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                <span className="hidden sm:inline">{soundEnabled ? copy.chat.soundOn : copy.chat.soundOff}</span>
              </button>
            )}

            {showHeaderReport && (
              <button
                type="button"
                disabled={fullRoomReported}
                onClick={() => {
                  setReportingMessage(null);
                  setFullReportOpen(true);
                }}
                aria-label={fullRoomReported ? 'Reported' : copy.chat.report}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                  fullRoomReported
                    ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 cursor-default'
                    : 'bg-red-500/15 text-red-600 dark:text-red-400 hover:bg-red-500/25 active:bg-red-500/30'
                }`}
              >
                <Flag className="w-3.5 h-3.5 shrink-0" />
                <span>{fullRoomReported ? 'Sent' : copy.chat.report}</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {systemNotice && (
        <div className="shrink-0 bg-amber-500/15 px-4 py-2 text-center text-xs font-medium text-amber-700 dark:text-amber-300">
          {systemNotice}
        </div>
      )}

      {/* Main chat frame — strictly single-axis internal scroll */}
      <main className="flex-1 min-h-0 overflow-hidden w-full max-w-4xl mx-auto flex flex-col sm:px-6 sm:py-4">
        <div className="flex-1 min-h-0 flex flex-col sm:rounded-2xl bg-white/88 dark:bg-[#131724]/88 backdrop-blur-sm overflow-hidden soft-card-glow">
          {/* Quiet status strip */}
          <div className="shrink-0 px-4 sm:px-5 py-2.5 bg-slate-50/70 dark:bg-white/[0.02] flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
            <div className="flex items-center gap-2 min-w-0 truncate">
              {phase === 'matched' && (
                <>
                  <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                    {copy.chat.matchedWith}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="shrink-0">{region === 'bangladesh' ? copy.hero.bangladesh : copy.hero.worldwide}</span>
                </>
              )}
              {phase === 'searching' && (
                <span className="tabular-nums truncate">
                  {copy.chat.searchingHint} {region === 'bangladesh' ? copy.hero.bangladesh : copy.hero.worldwide} · {waitSeconds}s
                </span>
              )}
              {(phase === 'ended_by_me' || phase === 'ended_by_partner') && (
                <span>Chat ended · No messages saved</span>
              )}
              {phase === 'banned' && <span className="text-red-500 font-medium">{copy.chat.bannedTitle}</span>}
              {phase === 'maintenance' && <span className="text-amber-500 font-medium">{copy.chat.maintenanceTitle}</span>}
            </div>
            {linkBlockerEnabled && (
              <span className="hidden sm:inline text-[11px] opacity-70 shrink-0">No links allowed</span>
            )}
          </div>

          {/* Live admin meme/post popup — non-dismissible by users (only admin can turn ON/OFF), centered box card */}
          {(() => {
            const safeImg =
              livePost.imageUrl && isSafeImageUrl(livePost.imageUrl)
                ? livePost.imageUrl
                : '';
            const hasContent = Boolean(
              safeImg || livePost.title.trim() || livePost.caption.trim(),
            );
            const isVisible = livePost.enabled && hasContent;

            if (!isVisible) return null;

            return (
              <div className="shrink-0 px-3 sm:px-5 pt-3 pb-1.5 flex justify-center">
                <div className="live-post-pop w-full max-w-[270px] sm:max-w-[300px] rounded-2xl bg-gradient-to-br from-amber-500/14 via-violet-500/12 to-cyan-500/12 dark:from-amber-500/16 dark:via-violet-500/14 dark:to-cyan-500/14 overflow-hidden soft-card-glow flex flex-col">
                  {safeImg && (
                    <button
                      type="button"
                      onClick={() => setZoomLivePost(true)}
                      className="block w-full aspect-[4/3] max-h-[185px] sm:max-h-[210px] overflow-hidden bg-slate-900/10 dark:bg-black/30 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                      aria-label="View meme or image"
                    >
                      <img
                        src={safeImg}
                        alt={livePost.title || 'Live post'}
                        className="w-full h-full object-cover hover:scale-105 transition-transform duration-300"
                      />
                    </button>
                  )}

                  {(livePost.title.trim() || livePost.caption.trim()) ? (
                    <div className="px-3.5 py-2.5 text-center space-y-0.5">
                      <span className="block text-[10px] font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-300">
                        Featured Post
                      </span>
                      {livePost.title.trim() && (
                        <p className="font-display text-xs sm:text-sm font-bold text-slate-900 dark:text-white leading-snug line-clamp-2">
                          {livePost.title}
                        </p>
                      )}
                      {livePost.caption.trim() && (
                        <p className="text-[11px] sm:text-xs text-slate-600 dark:text-slate-300 line-clamp-2 leading-snug">
                          {livePost.caption}
                        </p>
                      )}
                    </div>
                  ) : (
                    <div className="px-3 py-1.5 text-center">
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-amber-600 dark:text-amber-300">
                        Featured Post
                      </span>
                    </div>
                  )}
                </div>
              </div>
            );
          })()}

          {/* Independently scrollable messages area */}
          <div
            ref={listRef}
            onScroll={handleListScroll}
            onClick={() => {
              if (reactPickerFor) setReactPickerFor(null);
            }}
            className="flex-1 min-h-0 overflow-y-auto overscroll-contain touch-pan-y chat-scroll px-4 sm:px-5 py-4 space-y-3"
          >
            {phase === 'banned' && (
              <div className="h-full flex flex-col items-center justify-center text-center max-w-md mx-auto py-10">
                <h2 className="font-display text-xl font-semibold text-red-500 mb-2">
                  {copy.chat.bannedTitle}
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-400 mb-6">{copy.chat.bannedDesc}</p>
                <button
                  type="button"
                  onClick={onBackHome}
                  className="px-5 py-2.5 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-sm font-semibold"
                >
                  {copy.chat.backHome}
                </button>
              </div>
            )}

            {phase === 'maintenance' && (
              <div className="h-full flex flex-col items-center justify-center text-center max-w-md mx-auto py-10">
                <h2 className="font-display text-xl font-semibold text-amber-500 mb-2">
                  {copy.chat.maintenanceTitle}
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-400 mb-6">{maintenanceMessage}</p>
                <button
                  type="button"
                  onClick={onBackHome}
                  className="px-5 py-2.5 rounded-lg bg-slate-100 dark:bg-white/10 text-sm font-medium"
                >
                  {copy.chat.backHome}
                </button>
              </div>
            )}

            {phase === 'searching' && (
              <div className="h-full flex flex-col items-center justify-center text-center max-w-md mx-auto py-10">
                <div className="w-10 h-10 rounded-full border-2 border-amber-500/30 border-t-amber-500 animate-spin mb-5" />
                <h2 className="font-display text-lg font-semibold mb-2">{copy.chat.searchingTitle}</h2>
                <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed mb-6">
                  {copy.chat.searchingSecondTabHint}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={handleCopyInvite}
                    className="px-4 py-2 rounded-lg bg-slate-100 dark:bg-white/5 text-sm font-medium inline-flex items-center gap-2 hover:bg-slate-200 dark:hover:bg-white/10 transition-colors whitespace-nowrap"
                  >
                    {copied ? <Check className="w-4 h-4 text-emerald-500" /> : <Copy className="w-4 h-4" />}
                    {copied ? copy.chat.linkCopied : copy.chat.copyLink}
                  </button>
                  <button
                    type="button"
                    onClick={onBackHome}
                    className="px-4 py-2 rounded-lg text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/5 transition-colors whitespace-nowrap"
                  >
                    {copy.chat.cancelSearch}
                  </button>
                </div>
              </div>
            )}

            {phase === 'matched' && messages.length === 0 && !strangerTyping && (
              <p className="text-center text-sm text-slate-500 dark:text-slate-400 py-8">
                {copy.chat.emptyPrompt}
              </p>
            )}

            {phase !== 'searching' && phase !== 'banned' && phase !== 'maintenance' && (
              <>
                {(() => {
                  const lastMyMessageId = [...messages]
                    .reverse()
                    .find((m) => m.sender === 'me')?.id;

                  return messages.map((msg) => {
                  if (msg.sender === 'system') {
                    return (
                      <div key={msg.id} className="text-center text-xs text-slate-500 dark:text-slate-400 py-1">
                        {msg.text}
                      </div>
                    );
                  }
                  const isMe = msg.sender === 'me';
                  const isHighlighted = highlightedId === msg.id;
                  const reactionList = [msg.myReaction, msg.strangerReaction].filter(Boolean) as string[];
                  const pickerOpen = reactPickerFor === msg.id;
                  const showReceipt = readReceiptsEnabled && isMe && msg.id === lastMyMessageId;
                  const isReported = reportedMessageIds.includes(msg.id);
                  const isVoice = msg.kind === 'voice';
                  const canReportThis = canReportMessages && !isMe;

                  return (
                    <div
                      key={msg.id}
                      ref={(el) => {
                        msgRefs.current[msg.id] = el;
                      }}
                      className={`group flex flex-col transition-colors rounded-xl px-1 py-0.5 ${
                        isMe ? 'items-end' : 'items-start'
                      } ${isHighlighted ? 'bg-amber-500/10' : ''}`}
                    >
                      <div
                        className={`flex items-end gap-1.5 max-w-[88%] sm:max-w-[78%] ${
                          isMe ? 'flex-row-reverse' : 'flex-row'
                        }`}
                      >
                        <div className="relative min-w-0">
                          <div
                            className={`rounded-2xl px-3.5 py-2 sm:px-4 sm:py-2.5 text-[14px] leading-relaxed break-words [overflow-wrap:anywhere] whitespace-pre-wrap ${
                              isMe
                                ? 'bg-amber-400 text-slate-950 font-medium rounded-br-sm soft-bubble-glow'
                                : 'bg-slate-100/95 dark:bg-[#1E2435]/95 text-slate-900 dark:text-slate-100 rounded-bl-sm'
                            }`}
                          >
                            {msg.replyTo && (
                              <button
                                type="button"
                                onClick={() => scrollToMessage(msg.replyTo!.id)}
                                className={`mb-2 w-full text-left rounded-lg px-2.5 py-1.5 text-xs transition-opacity hover:opacity-100 opacity-85 block ${
                                  isMe
                                    ? 'bg-black/10 text-slate-900'
                                    : 'bg-slate-200/80 dark:bg-white/10 text-slate-700 dark:text-slate-300'
                                }`}
                              >
                                <span className="block font-semibold text-[11px]">
                                  {msg.replyTo.sender === 'me' ? 'You' : 'Stranger'}
                                </span>
                                <span className="block truncate">{msg.replyTo.text}</span>
                              </button>
                            )}
                            {isVoice ? (
                              <div className="flex items-center gap-2.5 min-w-[180px] sm:min-w-[215px]">
                                <button
                                  type="button"
                                  disabled={Boolean(msg.voiceExpired)}
                                  onClick={() => handleTogglePlayVoice(msg)}
                                  aria-label={
                                    msg.voiceExpired
                                      ? 'Audio cleared'
                                      : playingVoiceId === msg.id
                                        ? 'Pause voice note'
                                        : 'Play voice note'
                                  }
                                  className={`w-9 h-9 rounded-full shrink-0 flex items-center justify-center transition-colors disabled:opacity-40 ${
                                    isMe
                                      ? 'bg-slate-950/15 hover:bg-slate-950/25 text-slate-950'
                                      : 'bg-amber-400/20 hover:bg-amber-400/30 text-amber-700 dark:text-amber-300'
                                  }`}
                                >
                                  {playingVoiceId === msg.id ? (
                                    <Pause className="w-4 h-4" />
                                  ) : (
                                    <Play className="w-4 h-4 ml-0.5" />
                                  )}
                                </button>
                                <div className="min-w-0 flex-1 space-y-1">
                                  <div className="flex items-center justify-between gap-2 text-xs font-semibold leading-tight">
                                    <span>
                                      {msg.voiceExpired
                                        ? 'Cleared from RAM'
                                        : playingVoiceId === msg.id
                                          ? 'Playing…'
                                          : 'Voice note'}
                                    </span>
                                    <span className={`text-[11px] font-mono tabular-nums ${isMe ? 'text-slate-900/75' : 'text-slate-500 dark:text-slate-400'}`}>
                                      {playingVoiceId === msg.id
                                        ? `${formatVoiceDuration(playingElapsed)} / ${formatVoiceDuration(msg.voiceDurationSec || 1)}`
                                        : formatVoiceDuration(msg.voiceDurationSec || 1)}
                                    </span>
                                  </div>
                                  <div className={`h-1.5 w-full rounded-full overflow-hidden ${isMe ? 'bg-slate-950/15' : 'bg-slate-300/70 dark:bg-white/10'}`}>
                                    <div
                                      className={`h-full rounded-full transition-[width] duration-150 ${isMe ? 'bg-slate-950/60' : 'bg-amber-500'}`}
                                      style={{
                                        width: `${playingVoiceId === msg.id ? Math.round(playingProgress * 100) : 0}%`,
                                      }}
                                    />
                                  </div>
                                </div>
                              </div>
                            ) : (
                              <span>{msg.text}</span>
                            )}
                          </div>

                          {/* Quick emoji reaction picker popover */}
                          {reactionsEnabled && pickerOpen && phase === 'matched' && (
                            <div
                              onClick={(e) => e.stopPropagation()}
                              className={`absolute bottom-full mb-1.5 z-20 flex items-center gap-0.5 sm:gap-1 rounded-full bg-white dark:bg-[#222B3A] shadow-lg px-1.5 py-1 ${
                                isMe ? 'right-0' : 'left-0'
                              }`}
                            >
                              {REACTION_EMOJIS.map((emoji) => (
                                <button
                                  key={emoji}
                                  type="button"
                                  onClick={() => handlePickReaction(msg, emoji)}
                                  className={`w-8 h-8 rounded-full text-base flex items-center justify-center hover:bg-slate-100 dark:hover:bg-white/10 transition-transform active:scale-90 ${
                                    msg.myReaction === emoji ? 'bg-amber-500/20' : ''
                                  }`}
                                >
                                  {emoji}
                                </button>
                              ))}
                            </div>
                          )}

                          {/* Rendered reactions */}
                          {reactionsEnabled && reactionList.length > 0 && (
                            <div
                              className={`flex items-center gap-1 mt-1 ${
                                isMe ? 'justify-end' : 'justify-start'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (phase === 'matched') {
                                    setReactPickerFor(pickerOpen ? null : msg.id);
                                  }
                                }}
                                className="inline-flex items-center gap-0.5 rounded-full bg-slate-100 dark:bg-[#1E2635] px-2 py-0.5 text-xs shadow-sm"
                              >
                                {reactionList.map((emoji, i) => (
                                  <span key={`${emoji}-${i}`}>{emoji}</span>
                                ))}
                              </button>
                            </div>
                          )}
                        </div>

                        {/* Direct Report button beside stranger voice notes on mobile too */}
                        {isVoice && canReportThis && (
                          <button
                            type="button"
                            disabled={isReported}
                            onClick={(e) => {
                              e.stopPropagation();
                              setReactPickerFor(null);
                              setReportingMessage(msg);
                            }}
                            aria-label={isReported ? 'Reported' : 'Report voice note'}
                            title={isReported ? 'Reported' : 'Report voice note'}
                            className={`flex sm:hidden items-center justify-center p-2 rounded-lg shrink-0 mb-1 transition-colors ${
                              isReported
                                ? 'text-red-500/70 cursor-default'
                                : 'text-slate-400 hover:text-red-500 active:text-red-500 bg-slate-100/80 dark:bg-white/5'
                            }`}
                          >
                            <Flag className="w-3.5 h-3.5" />
                          </button>
                        )}

                        {/* Always-visible Report button next to stranger voice notes, plus hover actions for messages */}
                        {((phase === 'matched' && (reactionsEnabled || repliesEnabled)) || canReportThis) && (
                          <div
                            className={`hidden sm:flex items-center gap-0.5 transition-opacity shrink-0 mb-0.5 ${
                              isVoice && canReportThis
                                ? 'opacity-100'
                                : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'
                            }`}
                          >
                            {phase === 'matched' && reactionsEnabled && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setReactPickerFor(pickerOpen ? null : msg.id);
                                }}
                                aria-label="React to message"
                                title="React"
                                className="p-1.5 rounded-lg text-slate-400 hover:text-amber-500 hover:bg-slate-100 dark:hover:bg-white/5"
                              >
                                <SmilePlus className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {phase === 'matched' && repliesEnabled && !isVoice && (
                              <button
                                type="button"
                                onClick={() => handleStartReply(msg)}
                                aria-label="Reply to message"
                                title="Reply"
                                className="p-1.5 rounded-lg text-slate-400 hover:text-amber-500 hover:bg-slate-100 dark:hover:bg-white/5"
                              >
                                <Reply className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {canReportThis && (
                              <button
                                type="button"
                                disabled={isReported}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setReactPickerFor(null);
                                  setReportingMessage(msg);
                                }}
                                aria-label={isReported ? 'Reported' : isVoice ? 'Report voice note' : copy.chat.report}
                                title={isReported ? 'Reported' : isVoice ? 'Report voice note' : copy.chat.report}
                                className={`p-1.5 rounded-lg transition-colors ${
                                  isReported
                                    ? 'text-red-500/70 cursor-default'
                                    : 'text-slate-400 hover:text-red-500 hover:bg-red-500/10'
                                }`}
                              >
                                <Flag className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="mt-1 px-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                        <span>
                          {isMe ? 'You' : 'Stranger'} · {formatTime(msg.timestamp)}
                          {msg.filtered ? ' · filtered' : ''}
                        </span>
                        {showReceipt && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span
                              className={
                                msg.seen
                                  ? 'text-amber-600 dark:text-amber-400 font-medium'
                                  : 'text-slate-400 dark:text-slate-500'
                              }
                            >
                              {msg.seen ? copy.chat.seenLabel : copy.chat.sentLabel}
                            </span>
                          </>
                        )}
                        {/* Mobile-friendly quiet action triggers right below bubble so message text keeps full width */}
                        {((phase === 'matched' && (reactionsEnabled || repliesEnabled)) || canReportThis) && (
                          <span className="inline-flex sm:hidden items-center gap-1 ml-1">
                            {phase === 'matched' && reactionsEnabled && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setReactPickerFor(pickerOpen ? null : msg.id);
                                }}
                                aria-label="React to message"
                                className="p-1 rounded text-slate-400 active:text-amber-500"
                              >
                                <SmilePlus className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {phase === 'matched' && repliesEnabled && !isVoice && (
                              <button
                                type="button"
                                onClick={() => handleStartReply(msg)}
                                aria-label="Reply to message"
                                className="p-1 rounded text-slate-400 active:text-amber-500"
                              >
                                <Reply className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {canReportThis && !isVoice && (
                              <button
                                type="button"
                                disabled={isReported}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setReactPickerFor(null);
                                  setReportingMessage(msg);
                                }}
                                aria-label={isReported ? 'Reported' : copy.chat.report}
                                className={`p-1 rounded inline-flex items-center gap-1 ${
                                  isReported ? 'text-red-500/70' : 'text-slate-400 active:text-red-500'
                                }`}
                              >
                                <Flag className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                });
                })()}

                {/* Animated typing indicator bubble */}
                {typingIndicatorEnabled && strangerTyping && phase === 'matched' && (
                  <div className="flex flex-col items-start" role="status" aria-live="polite">
                    <div className="rounded-2xl rounded-bl-sm bg-slate-100 dark:bg-[#1B222E] px-4 py-3 inline-flex items-center gap-2">
                      <span className="inline-flex items-center gap-1" aria-hidden="true">
                        <span className="w-1.5 h-1.5 rounded-full bg-slate-400 animate-bounce [animation-delay:-0.2s]" />
                        <span className="w-1.5 h-1.5 rounded-full bg-slate-400 animate-bounce [animation-delay:-0.1s]" />
                        <span className="w-1.5 h-1.5 rounded-full bg-slate-400 animate-bounce" />
                      </span>
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        {copy.chat.strangerTyping}
                      </span>
                    </div>
                  </div>
                )}

                {/* Ended state with both Find New Match & Back to Home */}
                {(phase === 'ended_by_partner' || phase === 'ended_by_me') && (
                  <div className="mt-6 pt-5 text-center space-y-4">
                    <p className="text-sm text-slate-600 dark:text-slate-400">
                      {phase === 'ended_by_partner' ? copy.chat.partnerLeft : copy.chat.youLeft}
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-3">
                      <button
                        type="button"
                        onClick={onNext}
                        className="px-5 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-semibold inline-flex items-center gap-2 transition-colors whitespace-nowrap"
                      >
                        <RefreshCw className="w-4 h-4" />
                        {copy.chat.findNew}
                      </button>
                      <button
                        type="button"
                        onClick={onBackHome}
                        className="px-5 py-2.5 rounded-lg bg-slate-100 dark:bg-white/10 text-sm font-medium hover:bg-slate-200 dark:hover:bg-white/15 transition-colors whitespace-nowrap"
                      >
                        {copy.chat.backHome}
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}

            <div ref={scrollEndRef} />
          </div>

          {/* Sticky bottom composer inside fixed viewport */}
          <div className="shrink-0 p-3 sm:p-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-slate-50/80 dark:bg-[#0D1117]/85 space-y-2">
            {repliesEnabled && replyingTo && phase === 'matched' && (
              <div className="flex items-center justify-between gap-3 rounded-xl bg-white dark:bg-[#1B222E] px-3.5 py-2 text-xs">
                <div className="min-w-0">
                  <div className="font-semibold text-amber-600 dark:text-amber-400 flex items-center gap-1.5">
                    <Reply className="w-3 h-3 shrink-0" />
                    <span>Replying to {replyingTo.sender === 'me' ? 'yourself' : 'Stranger'}</span>
                  </div>
                  <p className="text-slate-600 dark:text-slate-300 truncate mt-0.5">
                    {replyingTo.text}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setReplyingTo(null)}
                  aria-label="Cancel reply"
                  className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-white shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {voiceNotice && (
              <p className="text-xs text-amber-600 dark:text-amber-400 font-medium">{voiceNotice}</p>
            )}
            {linkBlocked && (
              <p className="text-xs text-red-500 font-medium">{copy.chat.linkBlockedWarn}</p>
            )}
            {rateLimited && (
              <p className="text-xs text-amber-600 dark:text-amber-400 font-medium">
                {copy.chat.rateLimitWarn}
              </p>
            )}

            {/* Live recording countdown bar while holding Push-to-Talk */}
            {voicePttEnabled && isRecording && (
              <div className="flex items-center justify-between gap-3 rounded-xl bg-red-500/12 px-3.5 py-2.5 text-xs">
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse shrink-0" />
                  <span className="font-mono font-semibold text-red-600 dark:text-red-400 tabular-nums shrink-0">
                    {secondsLeft}s left
                  </span>
                  <div className="flex-1 h-1.5 rounded-full bg-red-500/20 overflow-hidden max-w-[140px]">
                    <div
                      className="h-full bg-red-500 transition-all duration-200"
                      style={{ width: `${(secondsLeft / MAX_VOICE_SECONDS) * 100}%` }}
                    />
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => forceCancelRecording()}
                    className="px-2.5 py-1 rounded-lg bg-slate-900/10 dark:bg-white/10 text-slate-700 dark:text-slate-200 hover:bg-red-500/20 hover:text-red-500 inline-flex items-center gap-1 font-medium transition-colors"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Cancel</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => stopPttAndSend()}
                    className="px-2.5 py-1 rounded-lg bg-red-600 hover:bg-red-500 text-white font-semibold transition-colors"
                  >
                    Send
                  </button>
                </div>
              </div>
            )}

            {/* Input row + Push-to-Talk button + Send button */}
            <div className="flex items-end gap-2">
              <textarea
                ref={inputRef}
                rows={1}
                disabled={phase !== 'matched'}
                value={draft}
                onChange={(e) => handleInputChange(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={copy.chat.inputPlaceholder}
                className="flex-1 min-h-[44px] max-h-24 resize-none rounded-xl bg-white dark:bg-[#11161E] px-4 py-2.5 text-base sm:text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-amber-500/50 disabled:opacity-50"
              />

              {/* Push-to-Talk (hold-to-talk) button — 30s max, pure WebRTC RAM */}
              {voicePttEnabled && (
                <button
                  type="button"
                  disabled={phase !== 'matched' || isSendingVoice}
                  onContextMenu={(e) => e.preventDefault()}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    try {
                      e.currentTarget.setPointerCapture(e.pointerId);
                    } catch {
                      // Ignore if pointer capture isn't supported
                    }
                    pointerHeldRef.current = true;
                    void startPttRecording();
                  }}
                  onPointerUp={(e) => {
                    try {
                      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                        e.currentTarget.releasePointerCapture(e.pointerId);
                      }
                    } catch {
                      // Ignore release errors
                    }
                    pointerHeldRef.current = false;
                    stopPttAndSend();
                  }}
                  onPointerCancel={(e) => {
                    try {
                      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                        e.currentTarget.releasePointerCapture(e.pointerId);
                      }
                    } catch {
                      // Ignore release errors
                    }
                    forceCancelRecording();
                  }}
                  aria-label="Hold to talk (30s max)"
                  title={
                    canSendVoice
                      ? 'Hold to talk (max 30s, ephemeral)'
                      : 'Peer not connected for live voice'
                  }
                  className={`h-11 w-11 rounded-xl shrink-0 inline-flex items-center justify-center touch-none select-none transition-all disabled:opacity-40 ${
                    isRecording
                      ? 'bg-red-600 text-white scale-105 shadow-lg shadow-red-600/30'
                      : isSendingVoice
                        ? 'bg-amber-400/25 text-amber-500 animate-pulse'
                        : canSendVoice
                          ? 'bg-slate-200 dark:bg-[#1B222E] text-slate-800 dark:text-slate-100 hover:bg-amber-400/25 hover:text-amber-600 dark:hover:text-amber-300'
                          : 'bg-slate-200/70 dark:bg-[#1B222E]/70 text-slate-400'
                  }`}
                >
                  <Mic className={`w-4 h-4 ${isRecording ? 'animate-pulse' : ''}`} />
                </button>
              )}

              <button
                type="button"
                onClick={handleSend}
                disabled={phase !== 'matched' || !draft.trim()}
                aria-label={copy.chat.send}
                className="h-11 px-4 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-40 disabled:shadow-none text-slate-950 text-sm font-semibold inline-flex items-center gap-1.5 soft-cta-glow transition-all shrink-0 whitespace-nowrap"
              >
                <Send className="w-4 h-4" />
                <span className="hidden sm:inline">{copy.chat.send}</span>
              </button>
            </div>

            {/* Always-accessible Next, Stop & Voice Mute controls */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleNextClick}
                  disabled={phase === 'banned' || phase === 'maintenance'}
                  className={`h-9 px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap disabled:opacity-40 ${
                    confirmNext
                      ? 'bg-red-600 text-white hover:bg-red-500'
                      : 'bg-slate-200 dark:bg-[#1B222E] text-slate-900 dark:text-slate-100 hover:bg-slate-300 dark:hover:bg-[#252E3E]'
                  }`}
                >
                  <SkipForward className="w-3.5 h-3.5" />
                  <span>{confirmNext ? copy.chat.confirmNext : copy.chat.next}</span>
                </button>

                <button
                  type="button"
                  onClick={onStop}
                  disabled={phase === 'banned' || phase === 'maintenance' || phase === 'ended_by_me' || phase === 'ended_by_partner'}
                  className="h-9 px-3.5 rounded-lg bg-red-500/10 text-red-600 dark:text-red-400 hover:bg-red-500/20 disabled:opacity-40 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                >
                  <Square className="w-3 h-3" />
                  <span>{copy.chat.stop}</span>
                </button>

                {voicePttEnabled && (
                  <button
                    type="button"
                    onClick={onToggleVoiceMute}
                    aria-label={voiceMuted ? 'Unmute stranger voice' : 'Mute stranger voice'}
                    title={voiceMuted ? 'Unmute incoming voice' : 'Mute/block incoming voice'}
                    className={`h-9 px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1 transition-colors whitespace-nowrap ${
                      voiceMuted
                        ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                        : 'bg-slate-200/70 dark:bg-white/5 text-slate-600 dark:text-slate-300 hover:bg-slate-300/70 dark:hover:bg-white/10'
                    }`}
                  >
                    {voiceMuted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                    <span className="hidden sm:inline">{voiceMuted ? 'Voice muted' : 'Voice on'}</span>
                  </button>
                )}
              </div>

              {(phase === 'ended_by_me' || phase === 'ended_by_partner') ? (
                <button
                  type="button"
                  onClick={onBackHome}
                  className="h-9 px-3.5 rounded-lg bg-slate-200/80 dark:bg-white/10 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-300 dark:hover:bg-white/15 whitespace-nowrap"
                >
                  {copy.chat.backHome}
                </button>
              ) : phase === 'matched' && voicePttEnabled ? (
                <span className="text-[11px] text-slate-400 dark:text-slate-500 whitespace-nowrap truncate max-w-[165px]">
                  {voiceLinkState === 'open'
                    ? 'Live P2P voice ready'
                    : wsConnected
                      ? 'Live voice ready'
                      : 'Peer not connected for live voice'}
                </span>
              ) : null}
            </div>
          </div>
        </div>
      </main>

      <ReportModal
        open={Boolean(reportingMessage) || fullReportOpen}
        onClose={() => {
          setReportingMessage(null);
          setFullReportOpen(false);
        }}
        roomId={roomId || 'rm_unknown'}
        reportedSessionHash={partnerHash || 'anon_stranger'}
        reporterSessionHash={sessionHash || 'anon_user'}
        region={region}
        targetMessage={reportingMessage}
        messages={messages}
        copy={copy}
        onSubmitted={(messageId) => {
          if (messageId) {
            setReportedMessageIds((prev) =>
              prev.includes(messageId) ? prev : [...prev, messageId],
            );
          } else if (roomId) {
            setReportedRoomId(roomId);
          }
        }}
      />

      {/* Full-size preview modal for clicked meme/post image */}
      {zoomLivePost && livePost.enabled && livePost.imageUrl && isSafeImageUrl(livePost.imageUrl) && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setZoomLivePost(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 backdrop-blur-md p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-2xl w-full rounded-2xl overflow-hidden bg-[#0D1117] soft-card-glow"
          >
            <button
              type="button"
              onClick={() => setZoomLivePost(false)}
              aria-label="Close preview"
              className="absolute top-3 right-3 z-10 p-2 rounded-full bg-black/60 hover:bg-black/85 text-white transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
            <img
              src={livePost.imageUrl}
              alt={livePost.title || 'Live post'}
              className="w-full max-h-[76vh] object-contain bg-[#090C10]"
            />
            {(livePost.title.trim() || livePost.caption.trim()) && (
              <div className="px-4 py-3 bg-[#0D1117] text-white space-y-0.5">
                {livePost.title.trim() && (
                  <div className="font-display text-sm font-semibold">{livePost.title}</div>
                )}
                {livePost.caption.trim() && (
                  <p className="text-xs text-slate-300 leading-relaxed">{livePost.caption}</p>
                )}
              </div>
            )}
          </div>
        </div>
      )}
      {/* Attached playsInline audio element for reliable mobile Safari/Chrome RAM playback */}
      <audio ref={voiceAudioElRef} playsInline preload="auto" className="hidden" />
    </div>
  );
}

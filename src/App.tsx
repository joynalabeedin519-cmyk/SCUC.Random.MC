import { useCallback, useEffect, useRef, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { db, testConnection } from './firebase';
import { COPY } from './shared/i18n';
import {
  DEFAULT_LIVE_POST,
  DEFAULT_PLATFORM_SETTINGS,
  containsBlockedLink,
  type ChatMessage,
  type Language,
  type LivePost,
  type PlatformSettings,
  type Region,
  type ReplyPreview,
} from './shared/types';
import { playMatchChime, playMessagePop } from './lib/sound';
import {
  ICE_SERVERS,
  MAX_EPHEMERAL_VOICE_BUBBLES,
  VOICE_CHANNEL_LABEL,
  VoiceChunkAssembler,
  base64ToArrayBuffer,
  sendVoiceBlobOverDataChannel,
  sendVoiceBlobOverWsRelay,
} from './lib/voiceP2P';
import { ErrorBoundary } from './components/ErrorBoundary';
import { PublicSite } from './components/PublicSite';
import { ChatWorkspace, type ChatPhase, type VoiceLinkState } from './components/ChatWorkspace';
import { AdminCenter } from './components/AdminCenter';
import { SwarmRebuildOverlay } from './components/SwarmRebuildOverlay';

function getOrCreateSessionId(): string {
  const key = 'scucrandommc_sid';
  let existing = sessionStorage.getItem(key);
  if (!existing) {
    existing = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
    sessionStorage.setItem(key, existing);
  }
  return existing;
}

function isAdminPath(pathname: string): boolean {
  return pathname === '/admin' || pathname.startsWith('/admin/') || pathname === '/admin-center';
}

function AppContent() {
  const [route, setRoute] = useState<'public' | 'admin'>(() =>
    isAdminPath(window.location.pathname) ? 'admin' : 'public',
  );
  const [adminTab, setAdminTab] = useState<string>('overview');
  const [view, setView] = useState<'landing' | 'chat'>('landing');
  const [language, setLanguage] = useState<Language>('en');
  const [darkMode, setDarkMode] = useState<boolean>(true);
  const [region, setRegion] = useState<Region>('bangladesh');
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);

  const [settings, setSettings] = useState<PlatformSettings>({ ...DEFAULT_PLATFORM_SETTINGS });
  const [livePost, setLivePost] = useState<LivePost>({ ...DEFAULT_LIVE_POST });
  const [onlineCount, setOnlineCount] = useState<number>(1);
  const [activeChats, setActiveChats] = useState<number>(0);
  const [queuedCount, setQueuedCount] = useState<number>(0);

  // Ephemeral chat state — wiped on refresh, Next, or Stop
  const [phase, setPhase] = useState<ChatPhase>('searching');
  const [roomId, setRoomId] = useState<string | null>(null);
  const [partnerHash, setPartnerHash] = useState<string | null>(null);
  const [sessionHash, setSessionHash] = useState<string>('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [strangerTyping, setStrangerTyping] = useState<boolean>(false);
  const [rateLimited, setRateLimited] = useState<boolean>(false);
  const [linkBlocked, setLinkBlocked] = useState<boolean>(false);
  const [systemNotice, setSystemNotice] = useState<string | null>(null);
  const [voiceLinkState, setVoiceLinkState] = useState<VoiceLinkState>('idle');
  const [voiceMuted, setVoiceMuted] = useState<boolean>(false);
  const [wsConnected, setWsConnected] = useState<boolean>(false);

  const wsRef = useRef<WebSocket | null>(null);
  const iceServersRef = useRef<RTCIceServer[]>(ICE_SERVERS);
  const soundRef = useRef(soundEnabled);
  soundRef.current = soundEnabled;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const sessionHashRef = useRef<string>('');
  sessionHashRef.current = sessionHash;
  const voiceMutedRef = useRef<boolean>(false);
  voiceMutedRef.current = voiceMuted;

  // Ephemeral WebRTC DataChannel & strictly RAM-only voice buffer state
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const dcRef = useRef<RTCDataChannel | null>(null);
  const isOffererRef = useRef<boolean>(false);
  const iceRestartCountRef = useRef<number>(0);
  const iceRestartTimerRef = useRef<number | null>(null);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const earlySignalsRef = useRef<Array<{ signalType: string; payload: unknown }>>([]);
  const assemblerRef = useRef<VoiceChunkAssembler>(new VoiceChunkAssembler());
  const voiceBlobsRef = useRef<Map<string, Blob>>(new Map());
  const voiceBubbleOrderRef = useRef<string[]>([]);
  const stopRecorderCleanupRef = useRef<(() => void) | null>(null);
  const stopPlaybackCleanupRef = useRef<(() => void) | null>(null);

  const registerVoiceBlobInRam = useCallback((messageId: string, blob: Blob) => {
    voiceBlobsRef.current.set(messageId, blob);
    voiceBubbleOrderRef.current = [
      ...voiceBubbleOrderRef.current.filter((id) => id !== messageId),
      messageId,
    ];
    // Strictly keep at most 1–2 recent ephemeral voice bubbles in RAM
    const evicted: string[] = [];
    while (voiceBubbleOrderRef.current.length > MAX_EPHEMERAL_VOICE_BUBBLES) {
      const oldest = voiceBubbleOrderRef.current.shift();
      if (oldest) {
        voiceBlobsRef.current.delete(oldest);
        evicted.push(oldest);
      }
    }
    if (evicted.length > 0) {
      setMessages((prev) =>
        prev.map((m) => (evicted.includes(m.id) ? { ...m, voiceExpired: true } : m)),
      );
    }
  }, []);

  const clearVoiceMemoryOnly = useCallback(() => {
    stopRecorderCleanupRef.current?.();
    stopPlaybackCleanupRef.current?.();
    assemblerRef.current.clear();
    voiceBlobsRef.current.clear();
    voiceBubbleOrderRef.current = [];
  }, []);

  const teardownVoiceP2P = useCallback(() => {
    clearVoiceMemoryOnly();
    if (iceRestartTimerRef.current) {
      window.clearTimeout(iceRestartTimerRef.current);
      iceRestartTimerRef.current = null;
    }
    iceRestartCountRef.current = 0;
    isOffererRef.current = false;
    pendingIceRef.current = [];
    earlySignalsRef.current = [];
    if (dcRef.current) {
      try {
        dcRef.current.onopen = null;
        dcRef.current.onclose = null;
        dcRef.current.onerror = null;
        dcRef.current.onmessage = null;
        dcRef.current.close();
      } catch {
        // Ignore close errors
      }
      dcRef.current = null;
    }
    if (pcRef.current) {
      try {
        pcRef.current.onicecandidate = null;
        pcRef.current.ondatachannel = null;
        pcRef.current.onconnectionstatechange = null;
        pcRef.current.oniceconnectionstatechange = null;
        pcRef.current.close();
      } catch {
        // Ignore close errors
      }
      pcRef.current = null;
    }
    setVoiceLinkState('idle');
  }, [clearVoiceMemoryOnly]);

  const sendRtcSignal = useCallback(
    (signalType: 'offer' | 'answer' | 'ice', payload: unknown) => {
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'rtc_signal', signalType, payload }));
      }
    },
    [],
  );

  const handleVoiceFrame = useCallback(
    (frame: ArrayBuffer) => {
      if (voiceMutedRef.current) return;
      const completed = assemblerRef.current.pushFrame(frame);
      if (!completed) return;

      registerVoiceBlobInRam(completed.messageId, completed.blob);
      const voiceMsg: ChatMessage = {
        id: completed.messageId,
        sender: 'stranger',
        text: '',
        timestamp: new Date().toISOString(),
        kind: 'voice',
        voiceDurationSec: completed.durationSec,
        voiceMimeType: completed.mimeType,
      };
      setMessages((prev) =>
        prev.some((m) => m.id === voiceMsg.id) ? prev : [...prev, voiceMsg],
      );
      if (soundRef.current && settingsRef.current.soundEffectsEnabled) playMessagePop();
    },
    [registerVoiceBlobInRam],
  );

  const bindDataChannel = useCallback(
    (channel: RTCDataChannel) => {
      dcRef.current = channel;
      channel.binaryType = 'arraybuffer';
      if (channel.readyState === 'open') {
        setVoiceLinkState('open');
      }
      channel.onopen = () => {
        iceRestartCountRef.current = 0;
        if (iceRestartTimerRef.current) {
          window.clearTimeout(iceRestartTimerRef.current);
          iceRestartTimerRef.current = null;
        }
        setVoiceLinkState('open');
      };
      channel.onclose = () => setVoiceLinkState('closed');
      channel.onerror = () => setVoiceLinkState('closed');
      channel.onmessage = (ev) => {
        if (voiceMutedRef.current) {
          // Immediately discard incoming audio frames when muted/blocked
          return;
        }
        if (ev.data instanceof ArrayBuffer) {
          handleVoiceFrame(ev.data);
        } else if (ev.data instanceof Blob) {
          void ev.data
            .arrayBuffer()
            .then((buf) => handleVoiceFrame(buf))
            .catch(() => undefined);
        } else if (ArrayBuffer.isView(ev.data)) {
          const view = ev.data as ArrayBufferView;
          const copy = view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength);
          if (copy instanceof ArrayBuffer) {
            handleVoiceFrame(copy);
          }
        }
      };
    },
    [handleVoiceFrame],
  );

  const applyRtcSignalToPc = useCallback(
    async (pc: RTCPeerConnection, signalType: string, payload: unknown) => {
      if (signalType === 'offer' && payload && typeof payload === 'object') {
        // Avoid offer collision glare if both sides happen to be in have-local-offer
        if (pc.signalingState === 'have-local-offer' && isOffererRef.current) {
          return;
        }
        await pc.setRemoteDescription(new RTCSessionDescription(payload as RTCSessionDescriptionInit));
        const buffered = pendingIceRef.current.splice(0);
        for (const cand of buffered) {
          await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => undefined);
        }
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        if (pcRef.current === pc && pc.localDescription) {
          sendRtcSignal('answer', pc.localDescription);
        }
      } else if (signalType === 'answer' && payload && typeof payload === 'object') {
        if (pc.signalingState === 'have-local-offer') {
          await pc.setRemoteDescription(new RTCSessionDescription(payload as RTCSessionDescriptionInit));
          const buffered = pendingIceRef.current.splice(0);
          for (const cand of buffered) {
            await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => undefined);
          }
        }
      } else if (signalType === 'ice' && payload && typeof payload === 'object') {
        const cand = payload as RTCIceCandidateInit;
        if (pc.remoteDescription) {
          await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => undefined);
        } else if (pendingIceRef.current.length < 64) {
          pendingIceRef.current.push(cand);
        }
      }
    },
    [sendRtcSignal],
  );

  const scheduleIceRestart = useCallback(
    (pc: RTCPeerConnection) => {
      if (!isOffererRef.current || pcRef.current !== pc) return;
      if (iceRestartCountRef.current >= 2 || iceRestartTimerRef.current) return;
      iceRestartCountRef.current += 1;
      iceRestartTimerRef.current = window.setTimeout(() => {
        iceRestartTimerRef.current = null;
        if (pcRef.current !== pc || dcRef.current?.readyState === 'open') return;
        setVoiceLinkState('connecting');
        void pc
          .createOffer({ iceRestart: true })
          .then(async (offer) => {
            if (pcRef.current !== pc) return;
            await pc.setLocalDescription(offer);
            if (pcRef.current === pc && pc.localDescription) {
              sendRtcSignal('offer', pc.localDescription);
            }
          })
          .catch(() => setVoiceLinkState('closed'));
      }, 1200);
    },
    [sendRtcSignal],
  );

  const setupVoicePeerConnection = useCallback(
    async (myHash: string, partnerHashVal: string) => {
      // Preserve any early signals queued before setup started
      const queuedEarly = earlySignalsRef.current.splice(0);
      teardownVoiceP2P();
      if (typeof RTCPeerConnection === 'undefined') {
        setVoiceLinkState('unavailable');
        return;
      }

      setVoiceLinkState('connecting');
      const pc = new RTCPeerConnection({ iceServers: iceServersRef.current });
      pcRef.current = pc;
      const isOfferer = myHash < partnerHashVal;
      isOffererRef.current = isOfferer;

      pc.onicecandidate = (e) => {
        if (e.candidate && pcRef.current === pc) {
          sendRtcSignal('ice', e.candidate.toJSON());
        }
      };

      const handleStateCheck = () => {
        if (pcRef.current !== pc) return;
        const cState = pc.connectionState;
        const iState = pc.iceConnectionState;
        if (cState === 'connected' || iState === 'connected' || iState === 'completed') {
          if (dcRef.current?.readyState === 'open') {
            setVoiceLinkState('open');
          }
          return;
        }
        if (cState === 'failed' || iState === 'failed') {
          setVoiceLinkState('closed');
          scheduleIceRestart(pc);
        } else if (cState === 'disconnected' || iState === 'disconnected') {
          setVoiceLinkState('connecting');
          scheduleIceRestart(pc);
        } else if (cState === 'closed' || iState === 'closed') {
          setVoiceLinkState('closed');
        }
      };

      pc.onconnectionstatechange = handleStateCheck;
      pc.oniceconnectionstatechange = handleStateCheck;

      pc.ondatachannel = (ev) => {
        if (ev.channel.label === VOICE_CHANNEL_LABEL) {
          bindDataChannel(ev.channel);
        }
      };

      if (isOfferer) {
        const dc = pc.createDataChannel(VOICE_CHANNEL_LABEL, { ordered: true });
        bindDataChannel(dc);
        try {
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          if (pcRef.current === pc && pc.localDescription) {
            sendRtcSignal('offer', pc.localDescription);
          }
        } catch {
          setVoiceLinkState('closed');
        }
      }

      // Replay any early signals that arrived before pc was created
      for (const sig of queuedEarly) {
        try {
          await applyRtcSignalToPc(pc, sig.signalType, sig.payload);
        } catch {
          // Ignore stale signal
        }
      }
    },
    [applyRtcSignalToPc, bindDataChannel, scheduleIceRestart, sendRtcSignal, teardownVoiceP2P],
  );

  const handleIncomingRtcSignal = useCallback(
    async (signalType: string, payload: unknown) => {
      const pc = pcRef.current;
      if (!pc) {
        // Queue early offer/answer/ice until PeerConnection finishes initializing
        if (earlySignalsRef.current.length < 32) {
          earlySignalsRef.current.push({ signalType, payload });
        }
        return;
      }
      try {
        await applyRtcSignalToPc(pc, signalType, payload);
      } catch {
        setVoiceLinkState('closed');
      }
    },
    [applyRtcSignalToPc],
  );

  // Guaranteed cleanup on page refresh, tab close, or mobile app switch
  useEffect(() => {
    const cleanup = () => teardownVoiceP2P();
    window.addEventListener('beforeunload', cleanup);
    window.addEventListener('pagehide', cleanup);
    return () => {
      window.removeEventListener('beforeunload', cleanup);
      window.removeEventListener('pagehide', cleanup);
      cleanup();
    };
  }, [teardownVoiceP2P]);

  // Shut down live voice immediately if admin turns Push-to-Talk OFF mid-chat,
  // and automatically reconnect P2P voice if admin turns it back ON while matched.
  useEffect(() => {
    if (!settings.voicePttEnabled) {
      teardownVoiceP2P();
    } else if (phase === 'matched' && sessionHash && partnerHash && !pcRef.current) {
      void setupVoicePeerConnection(sessionHash, partnerHash);
    }
  }, [settings.voicePttEnabled, phase, sessionHash, partnerHash, teardownVoiceP2P, setupVoicePeerConnection]);

  // Sync theme class with <html>
  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  // Listen to browser back/forward for separate /admin route
  useEffect(() => {
    function onPopState() {
      setRoute(isAdminPath(window.location.pathname) ? 'admin' : 'public');
    }
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  function navigateToAdmin() {
    window.history.pushState({}, '', '/admin');
    setRoute('admin');
  }

  function navigateToPublic() {
    window.history.pushState({}, '', '/');
    setRoute('public');
  }

  // Auto-switch selected region if the current one is disabled from Admin Center
  useEffect(() => {
    setRegion((cur) => {
      if (cur === 'bangladesh' && !settings.bangladeshEnabled && settings.worldwideEnabled) {
        return 'worldwide';
      }
      if (cur === 'worldwide' && !settings.worldwideEnabled && settings.bangladeshEnabled) {
        return 'bangladesh';
      }
      return cur;
    });
  }, [settings.bangladeshEnabled, settings.worldwideEnabled]);

  // Startup connection check & public platform settings read
  useEffect(() => {
    void testConnection();
    void getDoc(doc(db, 'platform_settings', 'config'))
      .then((snap) => {
        if (snap.exists()) {
          const loaded = {
            ...DEFAULT_PLATFORM_SETTINGS,
            ...(snap.data() as Partial<PlatformSettings>),
          };
          setSettings(loaded);
          if (loaded.defaultRegion === 'bangladesh' && !loaded.bangladeshEnabled && loaded.worldwideEnabled) {
            setRegion('worldwide');
          } else if (loaded.defaultRegion === 'worldwide' && !loaded.worldwideEnabled && loaded.bangladeshEnabled) {
            setRegion('bangladesh');
          } else {
            setRegion(loaded.defaultRegion);
          }
        }
      })
      .catch(() => undefined);

    void getDoc(doc(db, 'live_broadcast', 'current'))
      .then((snap) => {
        if (snap.exists()) {
          const data = snap.data() as Partial<LivePost>;
          setLivePost((cur) => {
            if (cur.id) return cur;
            return {
              ...DEFAULT_LIVE_POST,
              id: typeof data.id === 'string' ? data.id : '',
              enabled: Boolean(data.enabled),
              title: typeof data.title === 'string' ? data.title : '',
              caption: typeof data.caption === 'string' ? data.caption : '',
              imageUrl: typeof data.imageUrl === 'string' ? data.imageUrl : '',
              updatedBy: typeof data.updatedBy === 'string' ? data.updatedBy : '',
              updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : '',
            };
          });
        }
      })
      .catch(() => undefined);

    // Load STUN + optional env-configured TURN servers for WebRTC
    void fetch('/api/rtc-config')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { iceServers?: RTCIceServer[] } | null) => {
        if (data && Array.isArray(data.iceServers) && data.iceServers.length > 0) {
          iceServersRef.current = data.iceServers;
        }
      })
      .catch(() => undefined);
  }, []);

  // Live WebSocket connection for ephemeral matching
  useEffect(() => {
    let closedByCleanup = false;
    let reconnectTimer: number | null = null;
    const sid = getOrCreateSessionId();

    function connect() {
      if (closedByCleanup) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const socket = new WebSocket(`${protocol}//${window.location.host}/ws?sid=${encodeURIComponent(sid)}`);
      wsRef.current = socket;

      socket.onopen = () => {
        setWsConnected(true);
      };

      socket.onmessage = (event) => {
        let data: Record<string, unknown>;
        try {
          data = JSON.parse(String(event.data)) as Record<string, unknown>;
        } catch {
          return;
        }

        switch (data.type) {
          case 'welcome': {
            setWsConnected(true);
            if (typeof data.sessionHash === 'string') {
              sessionHashRef.current = data.sessionHash;
              setSessionHash(data.sessionHash);
            }
            if (typeof data.onlineCount === 'number') setOnlineCount(data.onlineCount);
            if (typeof data.activeChats === 'number') setActiveChats(data.activeChats);
            if (typeof data.queuedCount === 'number') setQueuedCount(data.queuedCount);
            if (data.settings && typeof data.settings === 'object') {
              setSettings((prev) => ({
                ...prev,
                ...(data.settings as Partial<PlatformSettings>),
              }));
            }
            if (data.livePost && typeof data.livePost === 'object') {
              setLivePost({
                ...DEFAULT_LIVE_POST,
                ...(data.livePost as Partial<LivePost>),
              });
            }
            if (data.banned) {
              teardownVoiceP2P();
              setPhase('banned');
            }
            break;
          }
          case 'stats': {
            if (typeof data.onlineCount === 'number') setOnlineCount(data.onlineCount);
            if (typeof data.activeChats === 'number') setActiveChats(data.activeChats);
            if (typeof data.queuedCount === 'number') setQueuedCount(data.queuedCount);
            break;
          }
          case 'settings': {
            if (data.settings && typeof data.settings === 'object') {
              const incoming = data.settings as Partial<PlatformSettings>;
              setSettings((prev) => ({ ...prev, ...incoming }));
              if (
                incoming.maintenanceMode ||
                incoming.siteOnline === false ||
                incoming.chatEnabled === false
              ) {
                teardownVoiceP2P();
                setPhase('maintenance');
              }
              if (incoming.voicePttEnabled === false) {
                teardownVoiceP2P();
              }
            }
            break;
          }
          case 'queued': {
            teardownVoiceP2P();
            setMessages([]);
            setStrangerTyping(false);
            setRoomId(null);
            setPartnerHash(null);
            setPhase('searching');
            break;
          }
          case 'matched': {
            const pHash = String(data.partnerHash || '');
            setMessages([]);
            setStrangerTyping(false);
            setRoomId(String(data.roomId || ''));
            setPartnerHash(pHash);
            setPhase('matched');
            if (settingsRef.current.voicePttEnabled && sessionHashRef.current && pHash) {
              void setupVoicePeerConnection(sessionHashRef.current, pHash);
            }
            if (soundRef.current && settingsRef.current.soundEffectsEnabled) playMatchChime();
            break;
          }
          case 'rtc_signal': {
            if (!settingsRef.current.voicePttEnabled) break;
            if (typeof data.signalType === 'string') {
              void handleIncomingRtcSignal(data.signalType, data.payload);
            }
            break;
          }
          case 'message_ack': {
            const msg: ChatMessage = {
              id: String(data.id),
              sender: 'me',
              text: String(data.text || ''),
              timestamp: String(data.timestamp || new Date().toISOString()),
              filtered: Boolean(data.filtered),
              replyTo:
                data.replyTo && typeof data.replyTo === 'object'
                  ? (data.replyTo as ReplyPreview)
                  : undefined,
            };
            setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
            break;
          }
          case 'message': {
            const msg: ChatMessage = {
              id: String(data.id),
              sender: 'stranger',
              text: String(data.text || ''),
              timestamp: String(data.timestamp || new Date().toISOString()),
              filtered: Boolean(data.filtered),
              replyTo:
                data.replyTo && typeof data.replyTo === 'object'
                  ? (data.replyTo as ReplyPreview)
                  : undefined,
            };
            setStrangerTyping(false);
            setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
            if (soundRef.current && settingsRef.current.soundEffectsEnabled) playMessagePop();
            break;
          }
          case 'typing': {
            setStrangerTyping(Boolean(data.isTyping));
            break;
          }
          case 'partner_left': {
            teardownVoiceP2P();
            setStrangerTyping(false);
            setPhase('ended_by_partner');
            break;
          }
          case 'chat_ended': {
            teardownVoiceP2P();
            setStrangerTyping(false);
            setMessages([]);
            setPhase('ended_by_me');
            break;
          }
          case 'reaction_ack': {
            const targetId = String(data.messageId || '');
            const emoji = typeof data.emoji === 'string' ? data.emoji : null;
            setMessages((prev) =>
              prev.map((m) => (m.id === targetId ? { ...m, myReaction: emoji } : m)),
            );
            break;
          }
          case 'reaction': {
            const targetId = String(data.messageId || '');
            const emoji = typeof data.emoji === 'string' ? data.emoji : null;
            setMessages((prev) =>
              prev.map((m) => (m.id === targetId ? { ...m, strangerReaction: emoji } : m)),
            );
            break;
          }
          case 'messages_seen': {
            const lastId = String(data.lastMessageId || '');
            setMessages((prev) => {
              const targetIdx = prev.findIndex((m) => m.id === lastId);
              if (targetIdx === -1) {
                return prev.map((m) => (m.sender === 'me' ? { ...m, seen: true } : m));
              }
              return prev.map((m, idx) =>
                m.sender === 'me' && idx <= targetIdx ? { ...m, seen: true } : m,
              );
            });
            break;
          }
          case 'link_blocked': {
            setLinkBlocked(true);
            window.setTimeout(() => setLinkBlocked(false), 3200);
            break;
          }
          case 'rate_limited': {
            setRateLimited(true);
            window.setTimeout(() => setRateLimited(false), 2600);
            break;
          }
          case 'banned':
          case 'kicked': {
            teardownVoiceP2P();
            setMessages([]);
            setRoomId(null);
            setPartnerHash(null);
            setPhase('banned');
            break;
          }
          case 'maintenance': {
            teardownVoiceP2P();
            setPhase('maintenance');
            break;
          }
          case 'feature_disabled': {
            teardownVoiceP2P();
            if (typeof data.message === 'string') {
              setSystemNotice(data.message);
              window.setTimeout(() => setSystemNotice(null), 5000);
            }
            setView('landing');
            break;
          }
          case 'system_broadcast': {
            if (typeof data.message === 'string') {
              setSystemNotice(data.message);
              window.setTimeout(() => setSystemNotice(null), 9000);
            }
            break;
          }
          case 'voice_chunk': {
            if (!settingsRef.current.voicePttEnabled || voiceMutedRef.current) break;
            if (typeof data.data !== 'string' || typeof data.messageId !== 'string') break;
            const buf = base64ToArrayBuffer(data.data);
            if (!buf) break;
            const completed = assemblerRef.current.pushRawChunk(
              {
                messageId: String(data.messageId),
                mimeType: typeof data.mimeType === 'string' ? data.mimeType : 'audio/webm',
                chunkIndex: Number(data.chunkIndex),
                totalChunks: Number(data.totalChunks),
                durationSec: Number(data.durationSec) || 1,
              },
              buf,
            );
            if (!completed) break;
            registerVoiceBlobInRam(completed.messageId, completed.blob);
            const voiceMsg: ChatMessage = {
              id: completed.messageId,
              sender: 'stranger',
              text: '',
              timestamp: new Date().toISOString(),
              kind: 'voice',
              voiceDurationSec: completed.durationSec,
              voiceMimeType: completed.mimeType,
            };
            setMessages((prev) =>
              prev.some((m) => m.id === voiceMsg.id) ? prev : [...prev, voiceMsg],
            );
            if (soundRef.current && settingsRef.current.soundEffectsEnabled) playMessagePop();
            break;
          }
          case 'live_post': {
            if (data.post && typeof data.post === 'object') {
              setLivePost({
                ...DEFAULT_LIVE_POST,
                ...(data.post as Partial<LivePost>),
              });
            }
            break;
          }
        }
      };

      socket.onclose = () => {
        setWsConnected(false);
        if (!closedByCleanup) {
          reconnectTimer = window.setTimeout(connect, 2000);
        }
      };
    }

    connect();
    return () => {
      closedByCleanup = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, []);

  const joinQueue = useCallback(() => {
    teardownVoiceP2P();
    const paused =
      !settings.siteOnline ||
      !settings.chatEnabled ||
      settings.maintenanceMode ||
      (!settings.bangladeshEnabled && !settings.worldwideEnabled);
    setMessages([]);
    setRoomId(null);
    setPartnerHash(null);
    setStrangerTyping(false);
    setPhase(paused ? 'maintenance' : 'searching');
    setView('chat');
    if (!paused && wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: 'join_queue',
          region,
          interests: [],
        }),
      );
    }
  }, [
    teardownVoiceP2P,
    region,
    settings.siteOnline,
    settings.chatEnabled,
    settings.maintenanceMode,
    settings.bangladeshEnabled,
    settings.worldwideEnabled,
  ]);

  const handleStopChat = useCallback(() => {
    teardownVoiceP2P();
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'leave_chat' }));
      wsRef.current.send(JSON.stringify({ type: 'leave_queue' }));
    }
    setMessages([]);
    setStrangerTyping(false);
    setLinkBlocked(false);
    if (phase === 'searching') {
      setView('landing');
      return;
    }
    setPhase('ended_by_me');
  }, [phase, teardownVoiceP2P]);

  const handleBackHome = useCallback(() => {
    teardownVoiceP2P();
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'leave_chat' }));
      wsRef.current.send(JSON.stringify({ type: 'leave_queue' }));
    }
    setMessages([]);
    setStrangerTyping(false);
    setLinkBlocked(false);
    setView('landing');
  }, [teardownVoiceP2P]);

  const handleSendVoiceNote = useCallback(
    async (blob: Blob, durationSec: number): Promise<boolean> => {
      if (!settingsRef.current.voicePttEnabled) return false;
      const messageId = `v_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
      let sent = false;

      // Priority 1: Direct WebRTC DataChannel (pure P2P)
      const dc = dcRef.current;
      if (dc && dc.readyState === 'open') {
        try {
          sent = await sendVoiceBlobOverDataChannel(dc, messageId, blob, durationSec);
        } catch {
          sent = false;
        }
      }

      // Priority 2: Ephemeral RAM-only WebSocket chunk relay across different Wi-Fi / mobile-data NATs
      if (!sent && wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        try {
          sent = await sendVoiceBlobOverWsRelay(wsRef.current, messageId, blob, durationSec);
        } catch {
          sent = false;
        }
      }

      if (!sent) return false;

      registerVoiceBlobInRam(messageId, blob);
      const voiceMsg: ChatMessage = {
        id: messageId,
        sender: 'me',
        text: '',
        timestamp: new Date().toISOString(),
        kind: 'voice',
        voiceDurationSec: Math.max(1, Math.round(durationSec)),
        voiceMimeType: blob.type || 'audio/webm',
      };
      setMessages((prev) => [...prev, voiceMsg]);
      return true;
    },
    [registerVoiceBlobInRam],
  );

  const getVoiceBlob = useCallback((messageId: string): Blob | null => {
    return voiceBlobsRef.current.get(messageId) || null;
  }, []);

  const handleToggleVoiceMute = useCallback(() => {
    setVoiceMuted((prev) => {
      const next = !prev;
      if (next) {
        assemblerRef.current.clear();
      }
      return next;
    });
  }, []);

  const registerRecorderCleanup = useCallback((fn: (() => void) | null) => {
    stopRecorderCleanupRef.current = fn;
  }, []);

  const registerPlaybackCleanup = useCallback((fn: (() => void) | null) => {
    stopPlaybackCleanupRef.current = fn;
  }, []);

  const handleSendMessage = useCallback((text: string, replyTo?: ReplyPreview): boolean => {
    if (settingsRef.current.linkBlockerEnabled && containsBlockedLink(text)) {
      setLinkBlocked(true);
      window.setTimeout(() => setLinkBlocked(false), 3200);
      return false;
    }
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: 'message',
          text,
          ...(settingsRef.current.repliesEnabled && replyTo ? { replyTo } : {}),
        }),
      );
      return true;
    }
    return false;
  }, []);

  const handleReact = useCallback((messageId: string, emoji: string) => {
    if (!settingsRef.current.reactionsEnabled) return;
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'react', messageId, emoji }));
    }
  }, []);

  const handleMarkSeen = useCallback((lastMessageId: string) => {
    if (!settingsRef.current.readReceiptsEnabled) return;
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'seen', lastMessageId }));
    }
  }, []);

  const handleTypingChange = useCallback((isTyping: boolean) => {
    if (!settingsRef.current.typingIndicatorEnabled) return;
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'typing', isTyping }));
    }
  }, []);

  const swarmTriggerKey = `${route}:${route === 'public' ? view : adminTab}`;

  // Completely isolated Admin Center route
  if (route === 'admin') {
    return (
      <>
        <AdminCenter
          onBackToSite={navigateToPublic}
          onSettingsSynced={(next) => setSettings({ ...DEFAULT_PLATFORM_SETTINGS, ...next })}
          onLivePostSynced={(next) => setLivePost({ ...DEFAULT_LIVE_POST, ...next })}
          onTabChange={setAdminTab}
        />
        {settings.swarmEffectsEnabled && <SwarmRebuildOverlay triggerKey={swarmTriggerKey} />}
      </>
    );
  }

  if (view === 'chat') {
    return (
      <>
        <ChatWorkspace
          phase={phase}
          region={region}
          messages={messages}
          strangerTyping={strangerTyping}
          roomId={roomId}
          partnerHash={partnerHash}
          sessionHash={sessionHash}
          onlineCount={onlineCount}
          maintenanceMessage={settings.maintenanceMessage}
          rateLimited={rateLimited}
          linkBlocked={linkBlocked}
          soundEnabled={soundEnabled}
          systemNotice={systemNotice}
          reactionsEnabled={settings.reactionsEnabled}
          repliesEnabled={settings.repliesEnabled}
          readReceiptsEnabled={settings.readReceiptsEnabled}
          typingIndicatorEnabled={settings.typingIndicatorEnabled}
          reportingEnabled={settings.reportingEnabled}
          soundEffectsEnabled={settings.soundEffectsEnabled}
          linkBlockerEnabled={settings.linkBlockerEnabled}
          voicePttEnabled={settings.voicePttEnabled}
          livePost={livePost}
          voiceLinkState={voiceLinkState}
          wsConnected={wsConnected}
          voiceMuted={voiceMuted}
          copy={COPY[language]}
          onToggleSound={() => setSoundEnabled((s) => !s)}
          onToggleVoiceMute={handleToggleVoiceMute}
          onSendVoiceNote={handleSendVoiceNote}
          onGetVoiceBlob={getVoiceBlob}
          onRegisterRecorderCleanup={registerRecorderCleanup}
          onRegisterPlaybackCleanup={registerPlaybackCleanup}
          onSendMessage={handleSendMessage}
          onReact={handleReact}
          onMarkSeen={handleMarkSeen}
          onTypingChange={handleTypingChange}
          onNext={joinQueue}
          onStop={handleStopChat}
          onBackHome={handleBackHome}
        />
        {settings.swarmEffectsEnabled && <SwarmRebuildOverlay triggerKey={swarmTriggerKey} />}
      </>
    );
  }

  return (
    <>
      <PublicSite
        language={language}
        onChangeLanguage={setLanguage}
        darkMode={darkMode}
        onToggleTheme={() => setDarkMode((d) => !d)}
        region={region}
        onChangeRegion={setRegion}
        onlineCount={onlineCount}
        activeChats={activeChats}
        queuedCount={queuedCount}
        settings={settings}
        onStartChat={joinQueue}
        onOpenAdmin={navigateToAdmin}
      />
      {settings.swarmEffectsEnabled && <SwarmRebuildOverlay triggerKey={swarmTriggerKey} />}
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppContent />
    </ErrorBoundary>
  );
}

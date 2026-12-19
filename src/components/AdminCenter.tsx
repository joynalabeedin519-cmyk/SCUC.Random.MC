import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Activity,
  ArrowLeft,
  Ban,
  CheckCircle2,
  ClipboardList,
  ImagePlus,
  Lock,
  LogOut,
  Megaphone,
  RefreshCw,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from '../firebase';
import {
  fetchAdminOverview,
  hydrateStatsOnServer,
  kickSession,
  sendLiveBroadcast,
  syncAdminsToServer,
  syncBansToServer,
  syncSettingsToServer,
  updateLivePostOnServer,
} from '../lib/adminApi';
import {
  DEFAULT_LIVE_POST,
  DEFAULT_PLATFORM_SETTINGS,
  ID_PATTERN,
  PRIMARY_ADMIN_EMAIL,
  REPORT_REASON_LABELS,
  REPORT_RETENTION_DAYS,
  REPORT_RETENTION_MS,
  VALIDATION_LIMITS,
  isSafeImageUrl,
  type AdminOverviewResponse,
  type AdminUser,
  type BanDuration,
  type BannedSession,
  type DailyTelemetryPoint,
  type LivePost,
  type ModerationAction,
  type ModerationLog,
  type PlatformSettings,
  type ReportStatus,
  type SafetyReport,
} from '../shared/types';

type AdminTab =
  | 'overview'
  | 'live_post'
  | 'reports'
  | 'sessions'
  | 'bans'
  | 'settings'
  | 'logs'
  | 'admins';

interface AdminCenterProps {
  onBackToSite: () => void;
  onSettingsSynced: (s: PlatformSettings) => void;
  onLivePostSynced?: (p: LivePost) => void;
  onTabChange?: (tab: AdminTab) => void;
}

function formatDateTime(value: unknown): string {
  if (!value) return '—';
  try {
    if (typeof value === 'object' && value !== null && 'toDate' in value) {
      return (value as { toDate: () => Date }).toDate().toLocaleString([], {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    }
    return new Date(String(value)).toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

interface FeatureToggleRowProps {
  label: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  tone?: 'default' | 'danger' | 'power';
}

function FeatureToggleRow({
  label,
  description,
  checked,
  onChange,
  tone = 'default',
}: FeatureToggleRowProps) {
  const activeTrack =
    tone === 'danger'
      ? 'bg-red-500'
      : tone === 'power'
        ? 'bg-emerald-500'
        : 'bg-amber-500';
  const activeLabel =
    tone === 'danger'
      ? 'text-red-400'
      : tone === 'power'
        ? 'text-emerald-400'
        : 'text-amber-400';

  return (
    <div className="flex items-start justify-between gap-3 sm:gap-4 py-3.5">
      <div className="flex-1 min-w-0 pr-1">
        <div className="text-sm font-medium text-white leading-snug">{label}</div>
        <p className="text-xs text-slate-400 leading-relaxed mt-0.5">{description}</p>
      </div>
      <div className="flex items-center gap-2.5 shrink-0 pt-0.5">
        <span
          className={`font-mono text-[11px] font-semibold w-7 text-right ${
            checked ? activeLabel : 'text-slate-500'
          }`}
        >
          {checked ? 'ON' : 'OFF'}
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={checked}
          aria-label={label}
          onClick={() => onChange(!checked)}
          className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-amber-500/50 ${
            checked ? activeTrack : 'bg-white/15'
          }`}
        >
          <span
            className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform mt-0.5 ${
              checked ? 'translate-x-5' : 'translate-x-0.5'
            }`}
          />
        </button>
      </div>
    </div>
  );
}

export function AdminCenter({ onBackToSite, onSettingsSynced, onLivePostSynced, onTabChange }: AdminCenterProps) {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [isAuthorized, setIsAuthorized] = useState(false);
  const [checkingRole, setCheckingRole] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [tab, setTab] = useState<AdminTab>('overview');
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    onTabChange?.(tab);
  }, [tab, onTabChange]);

  // Admin data states
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [reports, setReports] = useState<SafetyReport[]>([]);
  const [bans, setBans] = useState<BannedSession[]>([]);
  const [logs, setLogs] = useState<ModerationLog[]>([]);
  const [admins, setAdmins] = useState<AdminUser[]>([]);
  const [settingsDraft, setSettingsDraft] = useState<PlatformSettings>({
    ...DEFAULT_PLATFORM_SETTINGS,
  });
  const [blockedWordsInput, setBlockedWordsInput] = useState(
    DEFAULT_PLATFORM_SETTINGS.blockedWords.join(', '),
  );
  const [loadingData, setLoadingData] = useState(false);

  // Filters & interactive selections
  const [reportFilter, setReportFilter] = useState<'all' | ReportStatus>('all');
  const [reportSearch, setReportSearch] = useState('');
  const [selectedReport, setSelectedReport] = useState<SafetyReport | null>(null);
  const [resolutionNote, setResolutionNote] = useState('');

  const [banSearch, setBanSearch] = useState('');
  const [newBanHash, setNewBanHash] = useState('');
  const [newBanReason, setNewBanReason] = useState('');
  const [newBanDuration, setNewBanDuration] = useState<BanDuration>('7d');

  const [broadcastText, setBroadcastText] = useState('');
  const [livePostDraft, setLivePostDraft] = useState<LivePost>({ ...DEFAULT_LIVE_POST });
  const [savingLivePost, setSavingLivePost] = useState(false);

  const [newAdminUid, setNewAdminUid] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminName, setNewAdminName] = useState('');

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(null), 3200);
  }

  // Subscribe to Firebase Auth
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthError(null);
      if (!nextUser) {
        setIsAuthorized(false);
        setAuthReady(true);
        return;
      }

      setCheckingRole(true);
      try {
        const emailLower = (nextUser.email || '').toLowerCase();
        const isPrimary =
          nextUser.emailVerified && emailLower === PRIMARY_ADMIN_EMAIL.toLowerCase();

        if (isPrimary) {
          setIsAuthorized(true);
        } else if (nextUser.emailVerified) {
          const [uidSnap, emailSnap] = await Promise.all([
            getDoc(doc(db, 'admins', nextUser.uid)).catch(() => null),
            emailLower
              ? getDoc(doc(db, 'admin_emails', emailLower)).catch(() => null)
              : Promise.resolve(null),
          ]);
          setIsAuthorized(Boolean(uidSnap?.exists() || emailSnap?.exists()));
        } else {
          setIsAuthorized(false);
        }
      } catch {
        setIsAuthorized(false);
      } finally {
        setCheckingRole(false);
        setAuthReady(true);
      }
    });
    return () => unsub();
  }, []);

  const recordLog = useCallback(
    async (action: ModerationAction, target: string, details: string) => {
      if (!user) return;
      try {
        await addDoc(collection(db, 'moderation_logs'), {
          adminUid: user.uid,
          adminEmail: (user.email || PRIMARY_ADMIN_EMAIL).slice(0, 160),
          action,
          target: target.slice(0, 160),
          details: details.slice(0, VALIDATION_LIMITS.logDetailsMaxLength),
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, 'moderation_logs');
      }
    },
    [user],
  );

  const purgeExpiredReports = useCallback(async (silent = false): Promise<number> => {
    if (!user || !isAuthorized) return 0;
    const cutoff = Timestamp.fromMillis(Date.now() - REPORT_RETENTION_MS);
    let totalDeleted = 0;
    try {
      while (true) {
        const expiredSnap = await getDocs(
          query(
            collection(db, 'reports'),
            where('createdAt', '<=', cutoff),
            limit(400),
          ),
        );
        if (expiredSnap.empty) break;
        const batch = writeBatch(db);
        expiredSnap.docs.forEach((d) => batch.delete(d.ref));
        await batch.commit();
        totalDeleted += expiredSnap.size;
        if (expiredSnap.size < 400) break;
      }
      if (totalDeleted > 0) {
        setReports((prev) =>
          prev.filter((r) => {
            if (!r.createdAt || typeof r.createdAt !== 'object' || !('toMillis' in r.createdAt)) {
              return true;
            }
            return (r.createdAt as { toMillis: () => number }).toMillis() > cutoff.toMillis();
          }),
        );
        if (!silent) {
          showToast(`Auto-deleted ${totalDeleted} report(s) older than ${REPORT_RETENTION_DAYS} days.`);
        }
      }
    } catch {
      // Non-fatal; will retry on next load/interval
    }
    return totalDeleted;
  }, [user, isAuthorized]);

  const loadAllAdminData = useCallback(async () => {
    if (!user || !isAuthorized) return;
    setLoadingData(true);
    try {
      // Automatically remove any reports older than 5 days from Firestore first
      const autoDeleted = await purgeExpiredReports(true);

      const [reportsSnap, bansSnap, logsSnap, adminsSnap, adminEmailsSnap, settingsSnap, livePostSnap] =
        await Promise.all([
          getDocs(
            query(
              collection(db, 'reports'),
              orderBy('createdAt', 'desc'),
              limit(50),
            ),
          ),
          getDocs(
            query(
              collection(db, 'banned_users'),
              orderBy('createdAt', 'desc'),
              limit(50),
            ),
          ),
          getDocs(
            query(
              collection(db, 'moderation_logs'),
              orderBy('createdAt', 'desc'),
              limit(60),
            ),
          ),
          getDocs(query(collection(db, 'admins'), limit(30))),
          getDocs(query(collection(db, 'admin_emails'), limit(50))).catch(() => null),
          getDoc(doc(db, 'platform_settings', 'config')),
          getDoc(doc(db, 'live_broadcast', 'current')).catch(() => null),
        ]);

      if (autoDeleted > 0) {
        showToast(`Auto-deleted ${autoDeleted} expired report(s) older than ${REPORT_RETENTION_DAYS} days.`);
      }

      const nextReports: SafetyReport[] = reportsSnap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<SafetyReport, 'id'>),
      }));
      const nextBans: BannedSession[] = bansSnap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<BannedSession, 'id'>),
      }));
      const nextLogs: ModerationLog[] = logsSnap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<ModerationLog, 'id'>),
      }));
      const uidAdmins: AdminUser[] = adminsSnap.docs.map((d) => ({
        id: d.id,
        source: 'uid' as const,
        ...(d.data() as Omit<AdminUser, 'id' | 'source'>),
      }));
      const emailAdmins: AdminUser[] = adminEmailsSnap
        ? adminEmailsSnap.docs.map((d) => ({
            id: d.id,
            source: 'email' as const,
            ...(d.data() as Omit<AdminUser, 'id' | 'source'>),
          }))
        : [];

      // Merge uniquely by lowercase email while retaining UID if known
      const mergedMap = new Map<string, AdminUser>();
      for (const a of emailAdmins) {
        mergedMap.set(a.email.toLowerCase(), a);
      }
      for (const a of uidAdmins) {
        const key = a.email.toLowerCase();
        const existing = mergedMap.get(key);
        if (!existing) {
          mergedMap.set(key, a);
        } else if (!existing.uid && a.uid) {
          mergedMap.set(key, { ...existing, uid: a.uid });
        }
      }
      const nextAdmins: AdminUser[] = Array.from(mergedMap.values());

      setReports(nextReports);
      setBans(nextBans);
      setLogs(nextLogs);
      setAdmins(nextAdmins);

      let nextSettings = { ...DEFAULT_PLATFORM_SETTINGS };
      if (settingsSnap.exists()) {
        nextSettings = {
          ...DEFAULT_PLATFORM_SETTINGS,
          ...(settingsSnap.data() as Partial<PlatformSettings>),
        };
      }
      setSettingsDraft(nextSettings);
      setBlockedWordsInput(nextSettings.blockedWords.join(', '));

      if (livePostSnap && livePostSnap.exists()) {
        const rawPost = livePostSnap.data() as Partial<LivePost>;
        const hydratedPost: LivePost = {
          id: typeof rawPost.id === 'string' ? rawPost.id : '',
          enabled: Boolean(rawPost.enabled),
          title: typeof rawPost.title === 'string' ? rawPost.title : '',
          caption: typeof rawPost.caption === 'string' ? rawPost.caption : '',
          imageUrl: typeof rawPost.imageUrl === 'string' ? rawPost.imageUrl : '',
          updatedBy: typeof rawPost.updatedBy === 'string' ? rawPost.updatedBy : PRIMARY_ADMIN_EMAIL,
          updatedAt: '',
        };
        setLivePostDraft(hydratedPost);
        onLivePostSynced?.(hydratedPost);
      }

      // Sync verified admin emails, active bans, and settings to server RAM
      await Promise.allSettled([
        syncAdminsToServer(nextAdmins.map((a) => a.email)),
        syncBansToServer(nextBans.filter((b) => b.active).map((b) => b.sessionHash)),
        syncSettingsToServer(nextSettings),
      ]);

      // Hydrate server RAM from persisted Firestore all-time/daily counters if higher
      try {
        const [allTimeSnap, dailySnap] = await Promise.all([
          getDoc(doc(db, 'site_stats', 'all_time')).catch(() => null),
          getDocs(query(collection(db, 'daily_stats'), orderBy('date', 'desc'), limit(30))).catch(() => null),
        ]);
        const daysMap: Record<string, { messages: number; visits: number; chats: number; blockedLinks: number; peakOnline: number }> = {};
        if (dailySnap) {
          for (const d of dailySnap.docs) {
            const raw = d.data() as Partial<DailyTelemetryPoint>;
            if (typeof raw.date === 'string') {
              daysMap[raw.date] = {
                messages: Number(raw.messages) || 0,
                visits: Number(raw.visits) || 0,
                chats: Number(raw.chats) || 0,
                blockedLinks: Number(raw.blockedLinks) || 0,
                peakOnline: Number(raw.peakOnline) || 0,
              };
            }
          }
        }
        const atData = allTimeSnap?.exists()
          ? (allTimeSnap.data() as Record<string, unknown>)
          : null;
        if (atData || Object.keys(daysMap).length > 0) {
          await hydrateStatsOnServer({
            totalMessagesAllTime: Number(atData?.totalMessages) || 0,
            totalVisitsAllTime: Number(atData?.totalVisits) || 0,
            totalChatsAllTime: Number(atData?.totalChats) || 0,
            totalBlockedLinksAllTime: Number(atData?.totalBlockedLinks) || 0,
            peakOnlineAllTime: Number(atData?.peakOnline) || 0,
            days: daysMap,
          }).catch(() => undefined);
        }
      } catch {
        // Non-fatal fallback
      }

      const live = await fetchAdminOverview().catch(() => null);
      if (live) {
        setOverview(live);
        void persistTelemetrySnapshotToFirestore(live);
      }
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.LIST, 'admin_center');
      } catch {
        // Logged structured error
      }
      showToast('Some admin records could not be loaded.');
    } finally {
      setLoadingData(false);
    }
  }, [user, isAuthorized, purgeExpiredReports]);

  // Periodically check and purge reports older than 5 days while Admin Center stays open
  useEffect(() => {
    if (!user || !isAuthorized) return;
    const id = window.setInterval(() => {
      void purgeExpiredReports(false);
    }, 60 * 60 * 1000);
    return () => window.clearInterval(id);
  }, [user, isAuthorized, purgeExpiredReports]);

  const persistTelemetrySnapshotToFirestore = useCallback(async (live: AdminOverviewResponse) => {
    try {
      await setDoc(doc(db, 'site_stats', 'all_time'), {
        totalMessages: live.totalMessagesAllTime,
        totalVisits: live.totalVisitsAllTime,
        totalChats: live.totalChatsAllTime,
        totalBlockedLinks: live.totalBlockedLinksAllTime,
        peakOnline: live.peakOnlineAllTime,
        updatedAt: serverTimestamp(),
      });
      const todayKey = new Date().toISOString().slice(0, 10);
      const todayRow = live.dailyHistory.find((d) => d.date === todayKey);
      if (todayRow) {
        await setDoc(doc(db, 'daily_stats', todayKey), {
          date: todayRow.date,
          messages: todayRow.messages,
          visits: todayRow.visits,
          chats: todayRow.chats,
          blockedLinks: todayRow.blockedLinks,
          peakOnline: todayRow.peakOnline,
          updatedAt: serverTimestamp(),
        });
      }
    } catch {
      // Non-fatal backup; server disk file still persists counts
    }
  }, []);

  useEffect(() => {
    if (isAuthorized && user) {
      void loadAllAdminData();
    }
  }, [isAuthorized, user, loadAllAdminData]);

  // Refresh live RAM telemetry every 2s while inside Admin Center (zero Firestore reads)
  // Back up aggregate all-time/today counters to Firestore every 30s
  useEffect(() => {
    if (!isAuthorized || !user) return;
    let tick = 0;
    const timer = window.setInterval(() => {
      tick += 1;
      void fetchAdminOverview()
        .then((res) => {
          setOverview(res);
          if (tick % 15 === 0) {
            void persistTelemetrySnapshotToFirestore(res);
          }
        })
        .catch(() => undefined);
    }, 2_000);
    return () => window.clearInterval(timer);
  }, [isAuthorized, user, persistTelemetrySnapshotToFirestore]);

  async function handleGoogleSignIn() {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Sign-in was cancelled or blocked.',
      );
    }
  }

  async function handleSignOut() {
    await signOut(auth);
    setIsAuthorized(false);
    setReports([]);
    setBans([]);
    setLogs([]);
    setOverview(null);
  }

  async function handleReportAction(
    report: SafetyReport,
    nextStatus: ReportStatus,
    alsoBan: boolean,
  ) {
    if (!report.id || !user) return;
    try {
      await updateDoc(doc(db, 'reports', report.id), {
        status: nextStatus,
        resolvedBy: user.email || PRIMARY_ADMIN_EMAIL,
        resolutionNote: resolutionNote.trim().slice(0, VALIDATION_LIMITS.reportNoteMaxLength),
        updatedAt: serverTimestamp(),
      });

      if (alsoBan) {
        const banId = `ban_${report.reportedSessionHash}`;
        const existingBan = bans.find((b) => b.id === banId);
        if (existingBan) {
          await updateDoc(doc(db, 'banned_users', banId), {
            active: true,
            reason: `From report ${report.id}: ${REPORT_REASON_LABELS[report.reason]}`,
            duration: '7d',
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(doc(db, 'banned_users', banId), {
            sessionHash: report.reportedSessionHash,
            reason: `From report ${report.id}: ${REPORT_REASON_LABELS[report.reason]}`,
            duration: '7d',
            active: true,
            bannedBy: user.email || PRIMARY_ADMIN_EMAIL,
            sourceReportId: report.id,
            createdAt: serverTimestamp(),
          });
        }
        await kickSession(report.reportedSessionHash).catch(() => undefined);
        await recordLog(
          'user_banned',
          report.reportedSessionHash,
          `Banned 7d via report ${report.id}`,
        );
      }

      const logAction: ModerationAction =
        nextStatus === 'dismissed'
          ? 'report_dismissed'
          : nextStatus === 'action_taken'
            ? 'report_action_taken'
            : 'report_reviewed';

      await recordLog(
        logAction,
        report.id,
        resolutionNote.trim() || `Marked report ${nextStatus}`,
      );

      setResolutionNote('');
      setSelectedReport(null);
      showToast(alsoBan ? 'Session banned and report resolved.' : `Report marked ${nextStatus}.`);
      await loadAllAdminData();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `reports/${report.id}`);
    }
  }

  async function handleQuickKick(sessionHash: string) {
    try {
      const res = await kickSession(sessionHash);
      await recordLog('user_kicked', sessionHash, 'Force-disconnected live session');
      showToast(res.kicked ? `Disconnected ${sessionHash}` : 'Session already offline');
      const live = await fetchAdminOverview().catch(() => null);
      if (live) setOverview(live);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Kick failed');
    }
  }

  async function handleManualBan(e: FormEvent) {
    e.preventDefault();
    if (!user) return;
    const hash = newBanHash.trim();
    if (!ID_PATTERN.test(hash) || hash.length < 4 || hash.length > 64) {
      showToast('Session hash must be 4–64 alphanumeric characters.');
      return;
    }
    const reason = newBanReason.trim() || 'Policy violation';
    try {
      const banId = `ban_${hash}`;
      const existingBan = bans.find((b) => b.id === banId);
      if (existingBan) {
        await updateDoc(doc(db, 'banned_users', banId), {
          active: true,
          reason: reason.slice(0, VALIDATION_LIMITS.banReasonMaxLength),
          duration: newBanDuration,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(doc(db, 'banned_users', banId), {
          sessionHash: hash,
          reason: reason.slice(0, VALIDATION_LIMITS.banReasonMaxLength),
          duration: newBanDuration,
          active: true,
          bannedBy: user.email || PRIMARY_ADMIN_EMAIL,
          createdAt: serverTimestamp(),
        });
      }
      await recordLog('user_banned', hash, `Banned (${newBanDuration}): ${reason}`);
      setNewBanHash('');
      setNewBanReason('');
      showToast(`Banned session ${hash}`);
      await loadAllAdminData();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'banned_users');
    }
  }

  async function handleToggleBan(ban: BannedSession) {
    if (!ban.id || !user) return;
    try {
      const nextActive = !ban.active;
      await updateDoc(doc(db, 'banned_users', ban.id), {
        active: nextActive,
        updatedAt: serverTimestamp(),
      });
      await recordLog(
        nextActive ? 'user_banned' : 'user_unbanned',
        ban.sessionHash,
        nextActive ? 'Re-enabled ban' : 'Revoked ban',
      );
      showToast(nextActive ? 'Ban reactivated.' : 'Ban revoked.');
      await loadAllAdminData();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `banned_users/${ban.id}`);
    }
  }

  async function handleSaveSettings(e: FormEvent) {
    e.preventDefault();
    if (!user) return;
    const parsedWords = blockedWordsInput
      .split(',')
      .map((w) => w.trim().toLowerCase())
      .filter(Boolean)
      .slice(0, VALIDATION_LIMITS.blockedWordsMaxItems);

    const payload: PlatformSettings = {
      ...DEFAULT_PLATFORM_SETTINGS,
      ...settingsDraft,
      blockedWords: parsedWords,
      maxMessagesPerMinute: Math.min(60, Math.max(5, Number(settingsDraft.maxMessagesPerMinute) || 25)),
      updatedBy: user.email || PRIMARY_ADMIN_EMAIL,
    };

    try {
      await setDoc(doc(db, 'platform_settings', 'config'), {
        ...payload,
        updatedAt: serverTimestamp(),
      });
      await syncSettingsToServer(payload);
      await recordLog(
        'settings_updated',
        'platform_settings/config',
        `Site:${payload.siteOnline ? 'ON' : 'OFF'} Chat:${payload.chatEnabled ? 'ON' : 'OFF'} BD:${payload.bangladeshEnabled ? 'ON' : 'OFF'} WW:${payload.worldwideEnabled ? 'ON' : 'OFF'} Maint:${payload.maintenanceMode ? 'ON' : 'OFF'}`,
      );
      onSettingsSynced(payload);
      setSettingsDraft(payload);
      showToast('All feature controls saved and applied live.');
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'platform_settings/config');
    }
  }

  async function handleSendBroadcast(e: FormEvent) {
    e.preventDefault();
    const msg = broadcastText.trim();
    if (!msg) return;
    try {
      const res = await sendLiveBroadcast(msg);
      setBroadcastText('');
      showToast(`Broadcast sent to ${res.deliveredTo} connected user(s).`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Broadcast failed');
    }
  }

  async function compressImageToDataUrl(file: File): Promise<string> {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Invalid image file'));
        el.src = objectUrl;
      });

      const encode = (maxSide: number, quality: number): string => {
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height, 1));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas unavailable');
        ctx.drawImage(img, 0, 0, w, h);
        const webp = canvas.toDataURL('image/webp', quality);
        if (webp.startsWith('data:image/webp')) return webp;
        return canvas.toDataURL('image/jpeg', quality);
      };

      let result = encode(720, 0.78);
      if (result.length > 500_000) {
        result = encode(560, 0.68);
      }
      if (result.length > 580_000) {
        result = encode(460, 0.6);
      }
      if (result.length > 595_000) {
        throw new Error('Image is still too large after compression. Try a smaller photo.');
      }
      return result;
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  async function handleLivePostFileChange(file: File | null) {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      showToast('Please select an image file (JPG, PNG, WebP, GIF).');
      return;
    }
    try {
      const dataUrl = await compressImageToDataUrl(file);
      setLivePostDraft((prev) => ({ ...prev, imageUrl: dataUrl }));
      showToast('Image ready! Click Publish to show it to online users.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not process image.');
    }
  }

  async function persistAndBroadcastLivePost(next: LivePost, actionLabel: string) {
    if (!user) return;
    const trimmedUrl = next.imageUrl.trim();
    if (trimmedUrl && !isSafeImageUrl(trimmedUrl)) {
      showToast('Use a valid https:// image URL or upload an image file.');
      return;
    }
    setSavingLivePost(true);
    try {
      const payload: LivePost = {
        id: next.id,
        enabled: Boolean(next.enabled),
        title: next.title.trim().slice(0, 100),
        caption: next.caption.trim().slice(0, 280),
        imageUrl: trimmedUrl,
        updatedBy: user.email || PRIMARY_ADMIN_EMAIL,
        updatedAt: new Date().toISOString(),
      };

      await setDoc(doc(db, 'live_broadcast', 'current'), {
        id: payload.id,
        enabled: payload.enabled,
        title: payload.title,
        caption: payload.caption,
        imageUrl: payload.imageUrl,
        updatedBy: payload.updatedBy,
        updatedAt: serverTimestamp(),
      });

      const res = await updateLivePostOnServer(payload);
      setLivePostDraft(res.post);
      onLivePostSynced?.(res.post);
      await recordLog(
        'settings_updated',
        'live_broadcast/current',
        `${actionLabel} (${payload.enabled ? 'ON' : 'OFF'})`,
      );
      showToast(
        payload.enabled
          ? `Live post published to ${res.deliveredTo} online user(s)!`
          : `Live post turned OFF (${res.deliveredTo} online user(s) updated).`,
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not update live post.');
    } finally {
      setSavingLivePost(false);
    }
  }

  async function handlePublishLivePost(e: FormEvent) {
    e.preventDefault();
    const hasContent = Boolean(
      livePostDraft.imageUrl.trim() ||
        livePostDraft.title.trim() ||
        livePostDraft.caption.trim(),
    );
    if (!hasContent) {
      showToast('Add an image, title, or caption before publishing.');
      return;
    }
    await persistAndBroadcastLivePost(
      {
        ...livePostDraft,
        id: `lp_${Date.now().toString(36)}`,
        enabled: true,
      },
      'Published live post',
    );
  }

  async function handleToggleLivePost(enabled: boolean) {
    const next: LivePost = {
      ...livePostDraft,
      enabled,
      id: enabled ? livePostDraft.id || `lp_${Date.now().toString(36)}` : livePostDraft.id,
    };
    setLivePostDraft(next);
    await persistAndBroadcastLivePost(next, enabled ? 'Enabled live post' : 'Disabled live post');
  }

  async function handleClearLivePost() {
    const cleared: LivePost = {
      ...DEFAULT_LIVE_POST,
      id: '',
      enabled: false,
    };
    setLivePostDraft(cleared);
    await persistAndBroadcastLivePost(cleared, 'Cleared live post');
  }

  async function handleAddAdmin(e: FormEvent) {
    e.preventDefault();
    if (!user) return;
    const uid = newAdminUid.trim();
    const email = newAdminEmail.trim().toLowerCase();
    const displayName = (newAdminName.trim() || email.split('@')[0] || 'Moderator').slice(0, 80);
    const emailPattern = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/;

    if (!emailPattern.test(email)) {
      showToast('Enter a valid Google email address.');
      return;
    }
    if (uid && !ID_PATTERN.test(uid)) {
      showToast('If provided, Firebase UID can only contain letters, numbers, _ and -.');
      return;
    }

    try {
      const emailPayload: Record<string, unknown> = {
        email: email.slice(0, 160),
        displayName,
        role: 'moderator',
        addedBy: user.email || PRIMARY_ADMIN_EMAIL,
        createdAt: serverTimestamp(),
      };
      if (uid) emailPayload.uid = uid;

      await setDoc(doc(db, 'admin_emails', email), emailPayload);

      if (uid) {
        await setDoc(doc(db, 'admins', uid), {
          uid,
          email: email.slice(0, 160),
          displayName,
          role: 'moderator',
          addedBy: user.email || PRIMARY_ADMIN_EMAIL,
          createdAt: serverTimestamp(),
        });
      }

      await recordLog(
        'admin_added',
        email,
        uid ? `Added moderator email with UID ${uid}` : 'Added moderator by Google email (no UID required)',
      );
      setNewAdminUid('');
      setNewAdminEmail('');
      setNewAdminName('');
      showToast(`Added admin access for ${email}`);
      await loadAllAdminData();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `admin_emails/${email}`);
    }
  }

  async function handleRemoveAdmin(adminDoc: AdminUser) {
    const emailLower = adminDoc.email.toLowerCase();
    if (emailLower === PRIMARY_ADMIN_EMAIL.toLowerCase()) {
      showToast('Primary owner cannot be removed.');
      return;
    }
    try {
      await Promise.allSettled([
        deleteDoc(doc(db, 'admin_emails', emailLower)),
        ...(adminDoc.uid ? [deleteDoc(doc(db, 'admins', adminDoc.uid))] : []),
        ...(adminDoc.id && adminDoc.source === 'uid' ? [deleteDoc(doc(db, 'admins', adminDoc.id))] : []),
      ]);
      await recordLog('admin_removed', adminDoc.email, 'Removed moderator access');
      showToast(`Removed ${adminDoc.email}`);
      await loadAllAdminData();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `admin_emails/${emailLower}`);
    }
  }

  const filteredReports = useMemo(() => {
    const q = reportSearch.trim().toLowerCase();
    return reports.filter((r) => {
      if (reportFilter !== 'all' && r.status !== reportFilter) return false;
      if (!q) return true;
      return (
        r.reportedSessionHash.toLowerCase().includes(q) ||
        r.reason.toLowerCase().includes(q) ||
        r.note.toLowerCase().includes(q) ||
        (r.id || '').toLowerCase().includes(q)
      );
    });
  }, [reports, reportFilter, reportSearch]);

  const filteredBans = useMemo(() => {
    const q = banSearch.trim().toLowerCase();
    if (!q) return bans;
    return bans.filter(
      (b) =>
        b.sessionHash.toLowerCase().includes(q) ||
        b.reason.toLowerCase().includes(q),
    );
  }, [bans, banSearch]);

  const pendingReportsCount = reports.filter((r) => r.status === 'pending').length;
  const activeBansCount = bans.filter((b) => b.active).length;

  // Loading auth state
  if (!authReady || checkingRole) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#090C10] admin-backlight-canvas text-slate-200 px-6">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 rounded-full border-2 border-amber-500/30 border-t-amber-500 animate-spin" />
          <p className="text-xs text-slate-400">Verifying Admin Center credentials...</p>
        </div>
      </div>
    );
  }

  // Gate 1: Not signed in
  if (!user) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#090C10] admin-backlight-canvas text-slate-100 px-6">
        <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#11161E]/90 backdrop-blur-md admin-card-backlight p-8">
          <div className="flex items-center gap-2.5 text-amber-400 mb-5">
            <Lock className="w-5 h-5" />
            <span className="text-xs font-medium tracking-wide">Restricted Access</span>
          </div>
          <h1 className="font-display text-2xl font-bold tracking-tight mb-2">
            SCUC.Random.MC Admin Center
          </h1>
          <p className="text-sm text-slate-400 leading-relaxed mb-6">
            This portal is strictly separated from the public chat site. Only authorized administrators may sign in to view reports, bans, or platform settings.
          </p>

          {authError && (
            <p className="text-xs text-red-400 bg-red-500/10 border border-red-500/20 rounded-lg px-3.5 py-2.5 mb-4">
              {authError}
            </p>
          )}

          <button
            type="button"
            onClick={handleGoogleSignIn}
            className="w-full py-3 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm transition-colors mb-3"
          >
            Sign in with Google
          </button>

          <button
            type="button"
            onClick={onBackToSite}
            className="w-full py-2.5 px-4 rounded-xl border border-white/10 text-slate-300 hover:bg-white/5 text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            Return to Public Chat
          </button>
        </div>
      </div>
    );
  }

  // Gate 2: Signed in, NOT authorized admin (403)
  if (!isAuthorized) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#090C10] admin-backlight-canvas text-slate-100 px-6">
        <div className="w-full max-w-md rounded-2xl border border-red-500/25 bg-[#11161E]/90 backdrop-blur-md admin-card-backlight p-8">
          <div className="flex items-center gap-2.5 text-red-400 mb-4">
            <XCircle className="w-5 h-5" />
            <span className="text-xs font-medium">Access Denied · 403</span>
          </div>
          <h1 className="font-display text-2xl font-bold tracking-tight mb-2">
            Admin authorization required
          </h1>
          <p className="text-sm text-slate-400 leading-relaxed mb-4">
            Your account (<span className="text-slate-200 font-mono text-xs">{user.email}</span>) does not have permission to enter the SCUC.Random.MC Admin Center. Normal users cannot access moderation tools, reports, or settings.
          </p>
          <p className="text-xs text-slate-500 mb-6">
            এই অ্যাকাউন্টটির Admin Center-এ প্রবেশের অনুমতি নেই। সাধারণ ইউজাররা অ্যাডমিন ফাংশন ব্যবহার করতে পারবেন না।
          </p>

          <div className="flex flex-col gap-2.5">
            <button
              type="button"
              onClick={handleSignOut}
              className="w-full py-2.5 px-4 rounded-xl bg-red-600 hover:bg-red-500 text-white font-semibold text-sm transition-colors"
            >
              Sign Out
            </button>
            <button
              type="button"
              onClick={onBackToSite}
              className="w-full py-2.5 px-4 rounded-xl border border-white/10 text-slate-300 hover:bg-white/5 text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
              Return to SCUC.Random.MC
            </button>
          </div>
        </div>
      </div>
    );
  }

  const navItems: { id: AdminTab; label: string; icon: typeof Activity; badge?: number }[] = [
    { id: 'overview', label: 'Overview', icon: Activity },
    { id: 'live_post', label: 'Live Post', icon: ImagePlus },
    { id: 'reports', label: 'Reports', icon: ShieldAlert, badge: pendingReportsCount },
    { id: 'sessions', label: 'Live Sessions', icon: Users, badge: overview?.onlineCount },
    { id: 'bans', label: 'Banned Users', icon: Ban, badge: activeBansCount },
    { id: 'settings', label: 'Controls & Settings', icon: Settings },
    { id: 'logs', label: 'Audit Logs', icon: ClipboardList },
    { id: 'admins', label: 'Admin Access', icon: ShieldCheck },
  ];

  return (
    <div className="min-h-screen flex bg-[#090C10] admin-backlight-canvas text-slate-100">
      {/* Isolated Admin Sidebar */}
      <aside className="hidden md:flex w-64 shrink-0 flex-col border-r border-white/10 bg-[#0D1117]/85 backdrop-blur-md admin-sidebar-backlight">
        <div className="h-16 px-5 border-b border-white/10 flex items-center gap-2">
          <Lock className="w-4 h-4 text-amber-400 shrink-0" />
          <span className="font-display text-sm font-bold tracking-tight whitespace-nowrap">
            Admin Center
          </span>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`w-full px-3 py-2.5 rounded-lg text-sm font-medium flex items-center justify-between gap-2 transition-colors ${
                  active
                    ? 'bg-amber-500/15 text-amber-300'
                    : 'text-slate-400 hover:text-white hover:bg-white/5'
                }`}
              >
                <span className="inline-flex items-center gap-2.5">
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </span>
                {typeof item.badge === 'number' && item.badge > 0 && (
                  <span className="font-mono text-xs tabular-nums opacity-80">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-white/10 space-y-3">
          <div className="text-xs text-slate-400 truncate">
            {user.email}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onBackToSite}
              className="flex-1 py-2 px-3 rounded-lg border border-white/10 text-xs font-medium text-slate-300 hover:bg-white/5 transition-colors whitespace-nowrap"
            >
              Public Site
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              aria-label="Sign out"
              className="p-2 rounded-lg border border-white/10 text-slate-400 hover:text-red-400 hover:bg-red-500/10 transition-colors"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main admin workspace */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-14 sm:h-16 shrink-0 border-b border-white/10 bg-[#0D1117]/82 backdrop-blur-md px-4 sm:px-8 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2 min-w-0">
            <span className="hidden sm:inline text-xs text-slate-500 whitespace-nowrap">SCUC.Random.MC / Admin Center /</span>
            <span className="sm:hidden text-xs text-amber-400 font-medium whitespace-nowrap">Admin /</span>
            <h1 className="font-display text-sm font-semibold text-white truncate">
              {navItems.find((n) => n.id === tab)?.label}
            </h1>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void loadAllAdminData()}
              disabled={loadingData}
              className="px-2.5 sm:px-3 py-1.5 rounded-lg border border-white/10 text-xs font-medium text-slate-300 hover:bg-white/5 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingData ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="md:hidden px-2.5 py-1.5 rounded-lg border border-white/10 text-xs font-medium text-slate-300 hover:bg-white/5 whitespace-nowrap"
            >
              Out
            </button>
          </div>
        </header>

        {/* Mobile tab switcher */}
        <div className="md:hidden overflow-x-auto border-b border-white/10 bg-[#0D1117]/82 backdrop-blur-md px-3 py-2 flex gap-1.5">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 ${
                tab === item.id ? 'bg-amber-500/20 text-amber-300' : 'text-slate-400'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <main className="flex-1 overflow-y-auto p-4 sm:p-8 space-y-5 sm:space-y-6">
          {toast && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-sm text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{toast}</span>
            </div>
          )}

          {/* OVERVIEW */}
          {tab === 'overview' && (
            <div className="space-y-5 sm:space-y-6">
              {/* Real-time Message Velocity Row */}
              <div>
                <h2 className="font-display text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2.5">
                  Live & Today
                </h2>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
                  <div className="rounded-xl border border-white/10 bg-[#11161E] p-3.5 sm:p-5">
                    <div className="text-[11px] sm:text-xs text-slate-400 leading-tight">Messages / Second</div>
                    <div className="font-mono text-2xl sm:text-3xl font-semibold tabular-nums mt-1.5 sm:mt-2 text-amber-400">
                      {overview?.messagesLastSecond ?? 0}
                    </div>
                  </div>
                  <div className="rounded-xl border border-white/10 bg-[#11161E] p-3.5 sm:p-5">
                    <div className="text-[11px] sm:text-xs text-slate-400 leading-tight">Messages / Minute</div>
                    <div className="font-mono text-2xl sm:text-3xl font-semibold tabular-nums mt-1.5 sm:mt-2 text-white">
                      {overview?.messagesLastMinute ?? 0}
                    </div>
                  </div>
                  <div className="rounded-xl border border-white/10 bg-[#11161E] p-3.5 sm:p-5">
                    <div className="text-[11px] sm:text-xs text-slate-400 leading-tight">Messages Today</div>
                    <div className="font-mono text-2xl sm:text-3xl font-semibold tabular-nums mt-1.5 sm:mt-2 text-white">
                      {overview?.messagesToday ?? 0}
                    </div>
                  </div>
                  <div className="rounded-xl border border-white/10 bg-[#11161E] p-3.5 sm:p-5">
                    <div className="text-[11px] sm:text-xs text-slate-400 leading-tight">Links Blocked Today</div>
                    <div className="font-mono text-2xl sm:text-3xl font-semibold tabular-nums mt-1.5 sm:mt-2 text-red-400">
                      {overview?.blockedLinksToday ?? 0}
                    </div>
                  </div>
                </div>
              </div>

              {/* Visits & Live Presence Row */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
                <div className="rounded-xl border border-white/10 bg-[#11161E] p-3.5 sm:p-5">
                  <div className="text-[11px] sm:text-xs text-slate-400 leading-tight">Visits Today</div>
                  <div className="font-mono text-2xl sm:text-3xl font-semibold tabular-nums mt-1.5 sm:mt-2 text-white">
                    {overview?.visitsToday ?? 0}
                  </div>
                </div>
                <div className="rounded-xl border border-white/10 bg-[#11161E] p-3.5 sm:p-5">
                  <div className="text-[11px] sm:text-xs text-slate-400 leading-tight">Chats Today</div>
                  <div className="font-mono text-2xl sm:text-3xl font-semibold tabular-nums mt-1.5 sm:mt-2 text-white">
                    {overview?.chatsToday ?? 0}
                  </div>
                </div>
                <div className="rounded-xl border border-white/10 bg-[#11161E] p-3.5 sm:p-5">
                  <div className="text-[11px] sm:text-xs text-slate-400 leading-tight">
                    Online Now (Peak {overview?.peakOnlineToday ?? 0})
                  </div>
                  <div className="font-mono text-2xl sm:text-3xl font-semibold tabular-nums mt-1.5 sm:mt-2 text-emerald-400">
                    {overview?.onlineCount ?? 0}
                  </div>
                </div>
                <div className="rounded-xl border border-white/10 bg-[#11161E] p-3.5 sm:p-5">
                  <div className="text-[11px] sm:text-xs text-slate-400 leading-tight">Reports / Bans</div>
                  <div className="font-mono text-2xl sm:text-3xl font-semibold tabular-nums mt-1.5 sm:mt-2 text-white">
                    {pendingReportsCount} <span className="text-slate-500 text-lg sm:text-xl">/</span> {activeBansCount}
                  </div>
                </div>
              </div>

              {/* All-Time History Totals */}
              <div>
                <h2 className="font-display text-xs font-semibold uppercase tracking-wider text-amber-400 mb-2.5">
                  All-Time History (সর্বমোট রেকর্ড)
                </h2>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
                  <div className="rounded-xl border border-amber-500/25 bg-[#11161E] p-3.5 sm:p-5">
                    <div className="text-[11px] sm:text-xs text-slate-400 leading-tight">All-Time Messages</div>
                    <div className="font-mono text-2xl sm:text-3xl font-semibold tabular-nums mt-1.5 sm:mt-2 text-amber-300">
                      {(overview?.totalMessagesAllTime ?? 0).toLocaleString()}
                    </div>
                  </div>
                  <div className="rounded-xl border border-emerald-500/25 bg-[#11161E] p-3.5 sm:p-5">
                    <div className="text-[11px] sm:text-xs text-slate-400 leading-tight">All-Time Visitors</div>
                    <div className="font-mono text-2xl sm:text-3xl font-semibold tabular-nums mt-1.5 sm:mt-2 text-emerald-300">
                      {(overview?.totalVisitsAllTime ?? 0).toLocaleString()}
                    </div>
                  </div>
                  <div className="rounded-xl border border-white/10 bg-[#11161E] p-3.5 sm:p-5">
                    <div className="text-[11px] sm:text-xs text-slate-400 leading-tight">All-Time Chats</div>
                    <div className="font-mono text-2xl sm:text-3xl font-semibold tabular-nums mt-1.5 sm:mt-2 text-white">
                      {(overview?.totalChatsAllTime ?? 0).toLocaleString()}
                    </div>
                  </div>
                  <div className="rounded-xl border border-white/10 bg-[#11161E] p-3.5 sm:p-5">
                    <div className="text-[11px] sm:text-xs text-slate-400 leading-tight">
                      Peak Online / Blocked
                    </div>
                    <div className="font-mono text-2xl sm:text-3xl font-semibold tabular-nums mt-1.5 sm:mt-2 text-white">
                      {overview?.peakOnlineAllTime ?? 0} <span className="text-slate-500 text-lg sm:text-xl">/</span> {overview?.totalBlockedLinksAllTime ?? 0}
                    </div>
                  </div>
                </div>
              </div>

              {/* Real-time 20-second message chart */}
              <div className="rounded-xl border border-white/10 bg-[#11161E] p-4 sm:p-6">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
                  <div>
                    <h2 className="font-display text-sm sm:text-base font-semibold text-white">
                      Live Message Activity (Last 20s)
                    </h2>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Updates every 2s · Zero message content stored
                    </p>
                  </div>
                  <span className="font-mono text-xs text-slate-400 tabular-nums">
                    Active: {overview?.activeChats ?? 0} · Queue: {overview?.queuedCount ?? 0}
                  </span>
                </div>
                <div className="h-24 sm:h-28 flex items-end gap-1 sm:gap-1.5">
                  {(() => {
                    const points = overview?.recentTraffic || [];
                    const max = Math.max(1, ...points.map((p) => p.messages));
                    return points.length > 0 ? (
                      points.map((pt, i) => {
                        const heightPct = pt.messages === 0 ? 4 : Math.max(12, Math.round((pt.messages / max) * 100));
                        return (
                          <div
                            key={`${pt.label}-${i}`}
                            title={`${pt.label}: ${pt.messages} msg(s)`}
                            className="flex-1 flex flex-col items-center justify-end h-full"
                          >
                            <div
                              className={`w-full rounded-t transition-all duration-300 ${
                                pt.messages > 0 ? 'bg-amber-500' : 'bg-white/10'
                              }`}
                              style={{ height: `${heightPct}%` }}
                            />
                          </div>
                        );
                      })
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-xs text-slate-500">
                        Waiting for live traffic...
                      </div>
                    );
                  })()}
                </div>
                <div className="flex justify-between text-[10px] font-mono text-slate-500 mt-2">
                  <span>-20s</span>
                  <span>-10s</span>
                  <span>now</span>
                </div>
              </div>

              {/* Daily Message & Visitor History Table */}
              <div className="rounded-xl border border-white/10 bg-[#11161E] overflow-hidden">
                <div className="px-4 sm:px-6 py-4 border-b border-white/10 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-display text-sm sm:text-base font-semibold text-white">
                      Daily Message & Visitor History
                    </h2>
                    <p className="text-xs text-slate-400 mt-0.5">
                      সর্বশেষ ৩০ দিনের দৈনিক মোট মেসেজ ও ভিজিটর হিসাব (কোনো চ্যাট টেক্সট সেভ হয় না)।
                    </p>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  {!overview || overview.dailyHistory.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-400">
                      No daily history recorded yet.
                    </div>
                  ) : (
                    <table className="w-full text-left text-xs sm:text-sm">
                      <thead className="border-b border-white/10 text-[11px] sm:text-xs text-slate-400">
                        <tr>
                          <th className="py-2.5 px-3 sm:px-5 font-medium whitespace-nowrap">Date</th>
                          <th className="py-2.5 px-3 sm:px-5 font-medium text-right whitespace-nowrap">Messages</th>
                          <th className="py-2.5 px-3 sm:px-5 font-medium text-right whitespace-nowrap">Visitors</th>
                          <th className="py-2.5 px-3 sm:px-5 font-medium text-right whitespace-nowrap">Chats</th>
                          <th className="py-2.5 px-3 sm:px-5 font-medium text-right whitespace-nowrap">Peak</th>
                          <th className="py-2.5 px-3 sm:px-5 font-medium text-right whitespace-nowrap">Blocked</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/5 font-mono tabular-nums">
                        {overview.dailyHistory.map((row) => (
                          <tr key={row.date} className="hover:bg-white/[0.02]">
                            <td className="py-2.5 px-3 sm:px-5 text-slate-200 whitespace-nowrap">{row.date}</td>
                            <td className="py-2.5 px-3 sm:px-5 text-right text-amber-300">{row.messages.toLocaleString()}</td>
                            <td className="py-2.5 px-3 sm:px-5 text-right text-emerald-300">{row.visits.toLocaleString()}</td>
                            <td className="py-2.5 px-3 sm:px-5 text-right text-slate-200">{row.chats.toLocaleString()}</td>
                            <td className="py-2.5 px-3 sm:px-5 text-right text-slate-300">{row.peakOnline}</td>
                            <td className="py-2.5 px-3 sm:px-5 text-right text-red-400">{row.blockedLinks}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>

              <div className="grid lg:grid-cols-2 gap-5 sm:gap-6">
                {/* Live Broadcast */}
                <form
                  onSubmit={handleSendBroadcast}
                  className="rounded-xl border border-white/10 bg-[#11161E] p-6 space-y-4"
                >
                  <div className="flex items-center gap-2 text-amber-400">
                    <Megaphone className="w-4 h-4" />
                    <h2 className="font-display text-base font-semibold text-white">
                      Send Live System Notice
                    </h2>
                  </div>
                  <p className="text-xs text-slate-400">
                    Instantly displays a notice inside every currently open chat room without interrupting conversations.
                  </p>
                  <input
                    type="text"
                    maxLength={VALIDATION_LIMITS.announcementMaxLength}
                    value={broadcastText}
                    onChange={(e) => setBroadcastText(e.target.value)}
                    placeholder="e.g. Please keep conversations respectful."
                    className="w-full rounded-lg border border-white/10 bg-[#090C10] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                  />
                  <button
                    type="submit"
                    disabled={!broadcastText.trim()}
                    className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 text-sm font-semibold transition-colors"
                  >
                    Broadcast Now
                  </button>
                </form>

                {/* Runtime summary */}
                <div className="rounded-xl border border-white/10 bg-[#11161E] p-6 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-display text-base font-semibold text-white">
                      Runtime Summary
                    </h2>
                    <button
                      type="button"
                      onClick={() => setTab('settings')}
                      className="text-xs font-medium text-amber-400 hover:text-amber-300"
                    >
                      Manage Controls
                    </button>
                  </div>
                  <div className="divide-y divide-white/10 text-sm">
                    <div className="py-2 flex justify-between">
                      <span className="text-slate-400">Website status</span>
                      <span className={settingsDraft.siteOnline ? 'text-emerald-400 font-medium' : 'text-red-400 font-medium'}>
                        {settingsDraft.siteOnline ? 'Online' : 'Offline'}
                      </span>
                    </div>
                    <div className="py-2 flex justify-between">
                      <span className="text-slate-400">Random chat</span>
                      <span className={settingsDraft.chatEnabled ? 'text-emerald-400 font-medium' : 'text-red-400 font-medium'}>
                        {settingsDraft.chatEnabled ? 'Enabled' : 'Disabled'}
                      </span>
                    </div>
                    <div className="py-2 flex justify-between">
                      <span className="text-slate-400">Regions (BD / Worldwide)</span>
                      <span className="font-mono text-xs text-slate-200">
                        {settingsDraft.bangladeshEnabled ? 'ON' : 'OFF'} / {settingsDraft.worldwideEnabled ? 'ON' : 'OFF'}
                      </span>
                    </div>
                    <div className="py-2 flex justify-between">
                      <span className="text-slate-400">Link blocker</span>
                      <span className={settingsDraft.linkBlockerEnabled ? 'text-emerald-400 font-medium' : 'text-amber-400 font-medium'}>
                        {settingsDraft.linkBlockerEnabled ? 'Active' : 'Off'}
                      </span>
                    </div>
                    <div className="py-2 flex justify-between">
                      <span className="text-slate-400">Maintenance mode</span>
                      <span className={settingsDraft.maintenanceMode ? 'text-amber-400 font-medium' : 'text-emerald-400 font-medium'}>
                        {settingsDraft.maintenanceMode ? 'Active' : 'Off'}
                      </span>
                    </div>
                    <div className="py-2 flex justify-between">
                      <span className="text-slate-400">Server uptime</span>
                      <span className="font-mono tabular-nums text-xs text-slate-300">
                        {Math.floor((overview?.uptimeSeconds ?? 0) / 60)}m {(overview?.uptimeSeconds ?? 0) % 60}s
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* REPORTS QUEUE */}
          {tab === 'reports' && (
            <div className="space-y-4">
              <div className="rounded-xl border border-white/10 bg-[#11161E] px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <p className="text-slate-300">
                  Auto-cleanup active: Reports older than{' '}
                  <span className="font-semibold text-amber-300">{REPORT_RETENTION_DAYS} days</span>{' '}
                  are automatically deleted from the database (৫ দিন পর আপনাআপনি ডিলিট হয়ে যায়)।
                </p>
                <button
                  type="button"
                  onClick={() => {
                    void purgeExpiredReports(false).then((count) => {
                      if (count === 0) showToast(`No reports older than ${REPORT_RETENTION_DAYS} days found.`);
                    });
                  }}
                  className="px-2.5 py-1 rounded-lg border border-white/10 text-slate-300 hover:text-amber-300 hover:border-amber-500/30 transition-colors whitespace-nowrap"
                >
                  Clean Expired Now
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1 p-1 rounded-lg bg-[#11161E] border border-white/10 overflow-x-auto max-w-full">
                  {(['all', 'pending', 'reviewed', 'action_taken', 'dismissed'] as const).map((status) => (
                    <button
                      key={status}
                      type="button"
                      onClick={() => setReportFilter(status)}
                      className={`px-3 py-1.5 rounded-md text-xs font-medium capitalize whitespace-nowrap shrink-0 transition-colors ${
                        reportFilter === status
                          ? 'bg-amber-500 text-slate-950'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {status.replace('_', ' ')}
                    </button>
                  ))}
                </div>

                <div className="relative">
                  <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={reportSearch}
                    onChange={(e) => setReportSearch(e.target.value)}
                    placeholder="Search hash or note..."
                    className="pl-9 pr-3 py-2 rounded-lg border border-white/10 bg-[#11161E] text-xs text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                  />
                </div>
              </div>

              <div className="rounded-xl border border-white/10 bg-[#11161E] overflow-x-auto">
                {filteredReports.length === 0 ? (
                  <div className="p-10 text-center text-sm text-slate-400">
                    No safety reports match the current filter.
                  </div>
                ) : (
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-white/10 text-xs text-slate-400">
                      <tr>
                        <th className="py-3 px-4 font-medium">Reported Session</th>
                        <th className="py-3 px-4 font-medium">Reported Message</th>
                        <th className="py-3 px-4 font-medium">Reason</th>
                        <th className="py-3 px-4 font-medium">Region</th>
                        <th className="py-3 px-4 font-medium">Status</th>
                        <th className="py-3 px-4 font-medium">Submitted</th>
                        <th className="py-3 px-4 font-medium">Auto-Delete</th>
                        <th className="py-3 px-4 font-medium text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {filteredReports.map((r) => {
                        const snippet =
                          r.transcript.length === 1
                            ? r.transcript[0]?.text
                            : r.transcript.find((m) => m.sender === 'stranger')?.text ||
                              r.transcript[0]?.text ||
                              '';
                        let expiryLabel = `${REPORT_RETENTION_DAYS}d`;
                        if (r.createdAt && typeof r.createdAt === 'object' && 'toMillis' in r.createdAt) {
                          const msLeft =
                            (r.createdAt as { toMillis: () => number }).toMillis() +
                            REPORT_RETENTION_MS -
                            Date.now();
                          if (msLeft <= 0) {
                            expiryLabel = 'Expiring';
                          } else {
                            const hoursLeft = Math.floor(msLeft / (1000 * 60 * 60));
                            const daysLeft = Math.floor(hoursLeft / 24);
                            expiryLabel = daysLeft >= 1 ? `${daysLeft}d ${hoursLeft % 24}h` : `${Math.max(1, hoursLeft)}h`;
                          }
                        }
                        return (
                        <tr key={r.id} className="hover:bg-white/[0.02]">
                          <td className="py-3 px-4 font-mono text-xs whitespace-nowrap">{r.reportedSessionHash}</td>
                          <td className="py-3 px-4 max-w-[240px]">
                            {snippet ? (
                              <span className="block truncate text-xs text-red-300" title={snippet}>
                                “{snippet}”
                              </span>
                            ) : (
                              <span className="text-xs text-slate-500">—</span>
                            )}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">{REPORT_REASON_LABELS[r.reason]}</td>
                          <td className="py-3 px-4 capitalize text-slate-400">{r.region}</td>
                          <td className="py-3 px-4 capitalize text-xs">
                            <span
                              className={
                                r.status === 'pending'
                                  ? 'text-amber-400 font-medium'
                                  : r.status === 'action_taken'
                                    ? 'text-red-400 font-medium'
                                    : 'text-slate-400'
                              }
                            >
                              {r.status.replace('_', ' ')}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-400 tabular-nums whitespace-nowrap">
                            {formatDateTime(r.createdAt)}
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-400 font-mono tabular-nums whitespace-nowrap">
                            {expiryLabel}
                          </td>
                          <td className="py-3 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedReport(r);
                                setResolutionNote(r.resolutionNote || '');
                              }}
                              className="text-xs font-medium text-amber-400 hover:text-amber-300"
                            >
                              Review
                            </button>
                          </td>
                        </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
              </div>

              {/* Report Review Modal */}
              {selectedReport && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
                  <div className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-2xl border border-white/10 bg-[#11161E] overflow-hidden">
                    <div className="p-5 border-b border-white/10 flex items-center justify-between">
                      <div>
                        <h3 className="font-display text-lg font-semibold">
                          Review Report
                        </h3>
                        <p className="text-xs text-slate-400 font-mono mt-0.5">
                          Target: {selectedReport.reportedSessionHash} · Room: {selectedReport.roomId}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedReport(null)}
                        className="text-xs text-slate-400 hover:text-white"
                      >
                        Close
                      </button>
                    </div>

                    <div className="p-5 overflow-y-auto chat-scroll space-y-4">
                      <div className="text-sm">
                        <span className="text-slate-400">Reason: </span>
                        <span className="font-medium">{REPORT_REASON_LABELS[selectedReport.reason]}</span>
                      </div>
                      {selectedReport.note && (
                        <div className="text-sm text-slate-300 bg-[#090C10] border border-white/10 rounded-lg p-3">
                          {selectedReport.note}
                        </div>
                      )}

                      <div>
                        <div className="text-xs text-slate-400 mb-2">
                          {selectedReport.transcript.length === 1
                            ? 'Reported Message (Only this message was saved)'
                            : `Attached Messages (${selectedReport.transcript.length})`}
                        </div>
                        {selectedReport.transcript.length === 0 ? (
                          <div className="rounded-xl border border-white/10 bg-[#090C10] p-4">
                            <p className="text-xs text-slate-500">No message was attached.</p>
                          </div>
                        ) : selectedReport.transcript.length === 1 ? (
                          <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-4">
                            <div className="text-[11px] font-semibold text-red-400 mb-1.5">
                              Reported Stranger Message
                            </div>
                            <p className="text-sm text-white leading-relaxed break-words [overflow-wrap:anywhere] whitespace-pre-wrap">
                              {selectedReport.transcript[0].text}
                            </p>
                          </div>
                        ) : (
                          <div className="space-y-2 rounded-xl border border-white/10 bg-[#090C10] p-4 max-h-64 overflow-y-auto chat-scroll">
                            {selectedReport.transcript.map((m, idx) => (
                              <div key={idx} className="text-xs leading-relaxed">
                                <span
                                  className={
                                    m.sender === 'stranger'
                                      ? 'font-semibold text-red-400'
                                      : 'font-semibold text-slate-300'
                                  }
                                >
                                  {m.sender === 'stranger' ? 'Reported Stranger' : 'Reporter'}:
                                </span>{' '}
                                <span className="text-slate-200">{m.text}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      <div>
                        <label className="block text-xs text-slate-400 mb-1.5">
                          Moderator resolution note
                        </label>
                        <textarea
                          rows={2}
                          maxLength={VALIDATION_LIMITS.reportNoteMaxLength}
                          value={resolutionNote}
                          onChange={(e) => setResolutionNote(e.target.value)}
                          className="w-full rounded-lg border border-white/10 bg-[#090C10] px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                        />
                      </div>
                    </div>

                    <div className="p-5 border-t border-white/10 flex flex-wrap justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => void handleReportAction(selectedReport, 'dismissed', false)}
                        className="px-4 py-2 rounded-lg border border-white/15 text-xs font-medium text-slate-300 hover:bg-white/5"
                      >
                        Dismiss
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleReportAction(selectedReport, 'reviewed', false)}
                        className="px-4 py-2 rounded-lg border border-amber-500/40 text-xs font-medium text-amber-300 hover:bg-amber-500/10"
                      >
                        Mark Reviewed
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleReportAction(selectedReport, 'action_taken', true)}
                        className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-xs font-semibold text-white"
                      >
                        Ban 7d & Resolve
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* LIVE SESSIONS */}
          {tab === 'sessions' && (
            <div className="rounded-xl border border-white/10 bg-[#11161E] overflow-x-auto">
              {!overview || overview.sessions.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-400">
                  No active anonymous sessions connected right now.
                </div>
              ) : (
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-white/10 text-xs text-slate-400">
                    <tr>
                      <th className="py-3 px-4 font-medium">Session Hash</th>
                      <th className="py-3 px-4 font-medium">Region</th>
                      <th className="py-3 px-4 font-medium">State</th>
                      <th className="py-3 px-4 font-medium text-right">Msgs Sent</th>
                      <th className="py-3 px-4 font-medium text-right">Controls</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {overview.sessions.map((s) => (
                      <tr key={s.sessionHash} className="hover:bg-white/[0.02]">
                        <td className="py-3 px-4 font-mono text-xs">{s.sessionHash}</td>
                        <td className="py-3 px-4 capitalize text-slate-400">{s.region}</td>
                        <td className="py-3 px-4 capitalize text-xs">{s.status}</td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-xs">
                          {s.messageCount}
                        </td>
                        <td className="py-3 px-4 text-right space-x-3">
                          <button
                            type="button"
                            onClick={() => void handleQuickKick(s.sessionHash)}
                            className="text-xs font-medium text-amber-400 hover:text-amber-300"
                          >
                            Kick
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setNewBanHash(s.sessionHash);
                              setNewBanReason('Action from live session monitor');
                              setTab('bans');
                            }}
                            className="text-xs font-medium text-red-400 hover:text-red-300"
                          >
                            Ban
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}

          {/* BANNED USERS */}
          {tab === 'bans' && (
            <div className="space-y-6">
              <form
                onSubmit={handleManualBan}
                className="rounded-xl border border-white/10 bg-[#11161E] p-5 grid sm:grid-cols-12 gap-3 items-end"
              >
                <div className="sm:col-span-3">
                  <label className="block text-xs text-slate-400 mb-1">Session Hash</label>
                  <input
                    type="text"
                    required
                    value={newBanHash}
                    onChange={(e) => setNewBanHash(e.target.value)}
                    placeholder="e.g. a1b2c3d4e5f6"
                    className="w-full rounded-lg border border-white/10 bg-[#090C10] px-3 py-2 text-sm font-mono text-white"
                  />
                </div>
                <div className="sm:col-span-5">
                  <label className="block text-xs text-slate-400 mb-1">Reason</label>
                  <input
                    type="text"
                    required
                    maxLength={VALIDATION_LIMITS.banReasonMaxLength}
                    value={newBanReason}
                    onChange={(e) => setNewBanReason(e.target.value)}
                    placeholder="Reason for restriction"
                    className="w-full rounded-lg border border-white/10 bg-[#090C10] px-3 py-2 text-sm text-white"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs text-slate-400 mb-1">Duration</label>
                  <select
                    value={newBanDuration}
                    onChange={(e) => setNewBanDuration(e.target.value as BanDuration)}
                    className="w-full rounded-lg border border-white/10 bg-[#090C10] px-3 py-2 text-sm text-white"
                  >
                    <option value="24h">24h</option>
                    <option value="7d">7 days</option>
                    <option value="30d">30 days</option>
                    <option value="permanent">Permanent</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <button
                    type="submit"
                    className="w-full py-2 px-4 rounded-lg bg-red-600 hover:bg-red-500 text-white text-sm font-semibold"
                  >
                    Add Ban
                  </button>
                </div>
              </form>

              <div className="flex justify-end">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={banSearch}
                    onChange={(e) => setBanSearch(e.target.value)}
                    placeholder="Filter bans..."
                    className="pl-9 pr-3 py-2 rounded-lg border border-white/10 bg-[#11161E] text-xs text-white"
                  />
                </div>
              </div>

              <div className="rounded-xl border border-white/10 bg-[#11161E] overflow-x-auto">
                {filteredBans.length === 0 ? (
                  <div className="p-10 text-center text-sm text-slate-400">
                    No banned sessions found.
                  </div>
                ) : (
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-white/10 text-xs text-slate-400">
                      <tr>
                        <th className="py-3 px-4 font-medium">Session Hash</th>
                        <th className="py-3 px-4 font-medium">Reason</th>
                        <th className="py-3 px-4 font-medium">Duration</th>
                        <th className="py-3 px-4 font-medium">Status</th>
                        <th className="py-3 px-4 font-medium text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {filteredBans.map((b) => (
                        <tr key={b.id}>
                          <td className="py-3 px-4 font-mono text-xs">{b.sessionHash}</td>
                          <td className="py-3 px-4 text-slate-300">{b.reason}</td>
                          <td className="py-3 px-4 text-xs text-slate-400">{b.duration}</td>
                          <td className="py-3 px-4 text-xs">
                            <span className={b.active ? 'text-red-400 font-medium' : 'text-slate-500'}>
                              {b.active ? 'Active' : 'Revoked'}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => void handleToggleBan(b)}
                              className="text-xs font-medium text-amber-400 hover:text-amber-300"
                            >
                              {b.active ? 'Unban' : 'Re-ban'}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )}

          {/* LIVE POST / MEME BROADCAST */}
          {tab === 'live_post' && (
            <form onSubmit={handlePublishLivePost} className="max-w-3xl space-y-5">
              <div className="rounded-xl border border-white/10 bg-[#11161E] p-5 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display text-lg font-semibold text-white">
                      Live Meme / Post Popup
                    </h2>
                    <p className="text-xs text-slate-400 mt-0.5">
                      যারা এখন অনলাইনে চ্যাট করছেন, সবার চ্যাটের একদম ওপরে অ্যাডের মতো পপআপ আকারে এই মিম বা ছবি দেখাবে। বন্ধ থাকলে কোনো খালি বক্স দেখাবে না।
                    </p>
                  </div>
                  <span
                    className={`font-mono text-xs font-semibold px-2.5 py-1 rounded-lg ${
                      livePostDraft.enabled
                        ? 'bg-emerald-500/15 text-emerald-400'
                        : 'bg-white/5 text-slate-400'
                    }`}
                  >
                    {livePostDraft.enabled ? 'LIVE · ON' : 'OFF'}
                  </span>
                </div>

                <FeatureToggleRow
                  label="Show Live Post in Chats (চ্যাটে পপআপ চালু/বন্ধ)"
                  description="ON করলে সাথে সাথে সব অনলাইন চ্যাটরুমে পপআপ দেখাবে, OFF করলে সাথে সাথে লুকিয়ে যাবে।"
                  checked={livePostDraft.enabled}
                  onChange={(enabled) => void handleToggleLivePost(enabled)}
                />
              </div>

              <div className="rounded-xl border border-white/10 bg-[#11161E] p-5 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-medium text-slate-300">
                    Meme / Photo (ছবি আপলোড করুন অথবা লিংক দিন)
                  </label>
                  <label className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 text-xs font-semibold transition-colors">
                    <Upload className="w-3.5 h-3.5" />
                    <span>Upload Image</span>
                    <input
                      type="file"
                      accept="image/*"
                      className="sr-only"
                      onChange={(e) => {
                        const file = e.target.files?.[0] || null;
                        void handleLivePostFileChange(file);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>

                <input
                  type="text"
                  value={livePostDraft.imageUrl.startsWith('data:') ? '' : livePostDraft.imageUrl}
                  onChange={(e) =>
                    setLivePostDraft((prev) => ({ ...prev, imageUrl: e.target.value }))
                  }
                  placeholder={
                    livePostDraft.imageUrl.startsWith('data:')
                      ? 'Uploaded image attached (click Remove Image to replace with a URL)'
                      : 'Or paste image URL (https://...)'
                  }
                  className="w-full rounded-lg border border-white/10 bg-[#090C10] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                />

                {livePostDraft.imageUrl && (
                  <div className="flex items-start gap-3">
                    <img
                      src={livePostDraft.imageUrl}
                      alt="Preview"
                      className="w-28 h-28 rounded-xl object-cover border border-white/10 bg-[#090C10]"
                    />
                    <button
                      type="button"
                      onClick={() => setLivePostDraft((prev) => ({ ...prev, imageUrl: '' }))}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-white/10 text-xs text-slate-300 hover:text-red-400 hover:border-red-500/30 transition-colors"
                    >
                      <X className="w-3.5 h-3.5" />
                      Remove Image
                    </button>
                  </div>
                )}

                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs text-slate-400 mb-1.5">
                      Title (ঐচ্ছিক · max 100)
                    </label>
                    <input
                      type="text"
                      maxLength={100}
                      value={livePostDraft.title}
                      onChange={(e) =>
                        setLivePostDraft((prev) => ({ ...prev, title: e.target.value }))
                      }
                      placeholder="e.g. Today's Campus Meme"
                      className="w-full rounded-lg border border-white/10 bg-[#090C10] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1.5">
                      Short Caption (ঐচ্ছিক · max 280)
                    </label>
                    <input
                      type="text"
                      maxLength={280}
                      value={livePostDraft.caption}
                      onChange={(e) =>
                        setLivePostDraft((prev) => ({ ...prev, caption: e.target.value }))
                      }
                      placeholder="e.g. Exam week mood!"
                      className="w-full rounded-lg border border-white/10 bg-[#090C10] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                    />
                  </div>
                </div>

                {/* Live Chat Popup Preview */}
                {(livePostDraft.imageUrl || livePostDraft.title.trim() || livePostDraft.caption.trim()) && (
                  <div className="pt-2">
                    <div className="text-[11px] font-medium text-slate-400 mb-2">
                      Preview inside chat room:
                    </div>
                    <div className="rounded-2xl bg-gradient-to-r from-amber-500/14 via-violet-500/14 to-cyan-500/12 p-3 flex items-center gap-3 border border-white/10">
                      {livePostDraft.imageUrl && isSafeImageUrl(livePostDraft.imageUrl) && (
                        <img
                          src={livePostDraft.imageUrl}
                          alt="Live post preview"
                          className="w-16 h-16 sm:w-20 sm:h-20 rounded-xl object-cover shrink-0 bg-black/30"
                        />
                      )}
                      <div className="min-w-0 flex-1">
                        <span className="block text-[10px] font-semibold uppercase tracking-wider text-amber-300">
                          Featured Post
                        </span>
                        {livePostDraft.title.trim() && (
                          <p className="font-display text-sm font-bold text-white truncate mt-0.5">
                            {livePostDraft.title}
                          </p>
                        )}
                        {livePostDraft.caption.trim() && (
                          <p className="text-xs text-slate-300 line-clamp-2 mt-0.5">
                            {livePostDraft.caption}
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                  <button
                    type="button"
                    disabled={savingLivePost}
                    onClick={() => void handleClearLivePost()}
                    className="px-3.5 py-2 rounded-lg border border-white/10 text-xs font-medium text-slate-300 hover:text-red-400 hover:border-red-500/30 disabled:opacity-50 inline-flex items-center gap-1.5 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Clear & Remove
                  </button>

                  <button
                    type="submit"
                    disabled={savingLivePost}
                    className="px-5 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 text-sm font-semibold transition-colors whitespace-nowrap"
                  >
                    {savingLivePost ? 'Publishing...' : 'Publish to All Chats'}
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* PLATFORM FEATURE CONTROLS & SETTINGS */}
          {tab === 'settings' && (
            <form onSubmit={handleSaveSettings} className="max-w-3xl space-y-6">
              {/* Top summary header */}
              <div className="rounded-xl border border-white/10 bg-[#11161E] p-5 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="font-display text-lg font-semibold text-white">
                    All Function Controls
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    ওয়েবসাইটের প্রতিটি ফাংশন এখান থেকে তাৎক্ষণিক ON বা OFF করুন। পরিবর্তনগুলো সেভ করলেই লাইভ ইউজারদের কাছে সাথে সাথে কার্যকর হবে।
                  </p>
                </div>
                <div className="font-mono text-xs text-amber-400 tabular-nums shrink-0">
                  {[
                    settingsDraft.siteOnline,
                    settingsDraft.chatEnabled,
                    settingsDraft.bangladeshEnabled,
                    settingsDraft.worldwideEnabled,
                    settingsDraft.reactionsEnabled,
                    settingsDraft.repliesEnabled,
                    settingsDraft.readReceiptsEnabled,
                    settingsDraft.typingIndicatorEnabled,
                    settingsDraft.voicePttEnabled,
                    settingsDraft.linkBlockerEnabled,
                    settingsDraft.reportingEnabled,
                    settingsDraft.requireAgeGate,
                    settingsDraft.profanityFilterEnabled,
                    settingsDraft.swarmEffectsEnabled,
                    settingsDraft.soundEffectsEnabled,
                    settingsDraft.languageSwitcherEnabled,
                  ].filter(Boolean).length}{' '}
                  / 16 Active
                </div>
              </div>

              {/* 1. Website & Chat Master Power */}
              <section className="rounded-xl border border-white/10 bg-[#11161E] p-6 space-y-1">
                <div className="pb-2">
                  <h3 className="font-display text-sm font-semibold text-white">
                    1. Website & Chat Master Power
                  </h3>
                  <p className="text-xs text-slate-500">
                    পুরো ওয়েবসাইট, র‍্যান্ডম চ্যাট সিস্টেম এবং মেইনটেন্যান্স মোড নিয়ন্ত্রণ করুন।
                  </p>
                </div>
                <div className="divide-y divide-white/10">
                  <FeatureToggleRow
                    label="Entire Website (ওয়েবসাইট চালু/বন্ধ)"
                    description="OFF করলে সাধারণ ইউজারদের জন্য পুরো ওয়েবসাইট অফলাইন দেখাবে। শুধু অ্যাডমিন সেন্টার চালু থাকবে যাতে আপনি পরে আবার ON করতে পারেন।"
                    checked={settingsDraft.siteOnline}
                    tone="power"
                    onChange={(siteOnline) => setSettingsDraft({ ...settingsDraft, siteOnline })}
                  />
                  <FeatureToggleRow
                    label="Random Chat System (র‍্যান্ডম চ্যাট)"
                    description="OFF করলে ওয়েবসাইট খোলা থাকবে কিন্তু কেউ নতুন র‍্যান্ডম চ্যাট শুরু করতে পারবে না এবং চলমান কিউ বন্ধ হবে।"
                    checked={settingsDraft.chatEnabled}
                    tone="power"
                    onChange={(chatEnabled) => setSettingsDraft({ ...settingsDraft, chatEnabled })}
                  />
                  <FeatureToggleRow
                    label="Maintenance Mode (মেইনটেন্যান্স মোড)"
                    description="ON করলে নতুন ম্যাচিং সাময়িকভাবে স্থগিত হবে এবং নিচের মেসেজটি সবাই দেখতে পাবে।"
                    checked={settingsDraft.maintenanceMode}
                    tone="danger"
                    onChange={(maintenanceMode) =>
                      setSettingsDraft({ ...settingsDraft, maintenanceMode })
                    }
                  />
                </div>
                <div className="pt-3">
                  <label className="block text-xs text-slate-400 mb-1.5">
                    Offline / Maintenance Message
                  </label>
                  <input
                    type="text"
                    maxLength={VALIDATION_LIMITS.maintenanceMessageMaxLength}
                    value={settingsDraft.maintenanceMessage}
                    onChange={(e) =>
                      setSettingsDraft({ ...settingsDraft, maintenanceMessage: e.target.value })
                    }
                    className="w-full rounded-lg border border-white/10 bg-[#090C10] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                  />
                </div>
              </section>

              {/* 2. Region Matching */}
              <section className="rounded-xl border border-white/10 bg-[#11161E] p-6 space-y-1">
                <div className="pb-2">
                  <h3 className="font-display text-sm font-semibold text-white">
                    2. Region Matching (রিজিয়ন কন্ট্রোল)
                  </h3>
                  <p className="text-xs text-slate-500">
                    বাংলাদেশ ও ওয়ার্ল্ডওয়াইড চ্যাট অপশন আলাদা আলাদাভাবে ON বা OFF করুন।
                  </p>
                </div>
                <div className="divide-y divide-white/10">
                  <FeatureToggleRow
                    label="Bangladesh Chat (বাংলাদেশ অপশন)"
                    description="OFF করলে বাংলাদেশ রিজিয়ন বাটনটি বন্ধ হয়ে যাবে এবং অপেক্ষমাণ বাংলাদেশ কিউ ক্লিয়ার হবে।"
                    checked={settingsDraft.bangladeshEnabled}
                    tone="power"
                    onChange={(bangladeshEnabled) =>
                      setSettingsDraft({ ...settingsDraft, bangladeshEnabled })
                    }
                  />
                  <FeatureToggleRow
                    label="Worldwide Chat (ওয়ার্ল্ডওয়াইড অপশন)"
                    description="OFF করলে ওয়ার্ল্ডওয়াইড রিজিয়ন বাটনটি বন্ধ হয়ে যাবে এবং অপেক্ষমাণ ওয়ার্ল্ডওয়াইড কিউ ক্লিয়ার হবে।"
                    checked={settingsDraft.worldwideEnabled}
                    tone="power"
                    onChange={(worldwideEnabled) =>
                      setSettingsDraft({ ...settingsDraft, worldwideEnabled })
                    }
                  />
                </div>
                <div className="pt-3 max-w-xs">
                  <label className="block text-xs text-slate-400 mb-1.5">Default Region</label>
                  <select
                    value={settingsDraft.defaultRegion}
                    onChange={(e) =>
                      setSettingsDraft({
                        ...settingsDraft,
                        defaultRegion: e.target.value as 'bangladesh' | 'worldwide',
                      })
                    }
                    className="w-full rounded-lg border border-white/10 bg-[#090C10] px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                  >
                    <option value="bangladesh">Bangladesh</option>
                    <option value="worldwide">Worldwide</option>
                  </select>
                </div>
              </section>

              {/* 3. Chat Features */}
              <section className="rounded-xl border border-white/10 bg-[#11161E] p-6 space-y-1">
                <div className="pb-2">
                  <h3 className="font-display text-sm font-semibold text-white">
                    3. In-Chat Features (চ্যাট ফিচারসমূহ)
                  </h3>
                  <p className="text-xs text-slate-500">
                    চ্যাট রুমের ভেতরের ইমোজি রিঅ্যাকশন, রিপ্লাই, সিন/সেন্ট ও টাইপিং ইন্ডিকেটর নিয়ন্ত্রণ করুন।
                  </p>
                </div>
                <div className="divide-y divide-white/10">
                  <FeatureToggleRow
                    label="Emoji Reactions (ইমোজি রিঅ্যাকশন)"
                    description="মেসেজে ❤️ 😂 👍 😮 😢 🔥 রিঅ্যাকশন দেওয়া ও দেখার সুবিধা।"
                    checked={settingsDraft.reactionsEnabled}
                    onChange={(reactionsEnabled) =>
                      setSettingsDraft({ ...settingsDraft, reactionsEnabled })
                    }
                  />
                  <FeatureToggleRow
                    label="Message Replies (মেসেজ রিপ্লাই)"
                    description="নির্দিষ্ট কোনো মেসেজে ট্যাপ করে রিপ্লাই দেওয়া ও মূল মেসেজে জাম্প করার সুবিধা।"
                    checked={settingsDraft.repliesEnabled}
                    onChange={(repliesEnabled) =>
                      setSettingsDraft({ ...settingsDraft, repliesEnabled })
                    }
                  />
                  <FeatureToggleRow
                    label="Sent / Seen Receipts (সেন্ট / সিন স্ট্যাটাস)"
                    description="মেসেঞ্জারের মতো শেষ মেসেজের নিচে Sent এবং দেখলে Seen লেখা দেখাবে।"
                    checked={settingsDraft.readReceiptsEnabled}
                    onChange={(readReceiptsEnabled) =>
                      setSettingsDraft({ ...settingsDraft, readReceiptsEnabled })
                    }
                  />
                  <FeatureToggleRow
                    label="Typing Indicator (টাইপিং ইন্ডিকেটর)"
                    description="অন্যজন টাইপ করার সময় অ্যানিমেটেড টাইপিং বাবল দেখাবে।"
                    checked={settingsDraft.typingIndicatorEnabled}
                    onChange={(typingIndicatorEnabled) =>
                      setSettingsDraft({ ...settingsDraft, typingIndicatorEnabled })
                    }
                  />
                  <FeatureToggleRow
                    label="Push-to-Talk Voice (পুশ-টু-টক ভয়েস)"
                    description="চ্যাটের ভেতরে ৩০ সেকেন্ডের লাইভ P2P ভয়েস নোট পাঠানো ও শোনা চালু/বন্ধ করুন (কোনো অডিও সেভ হয় না)।"
                    checked={settingsDraft.voicePttEnabled}
                    onChange={(voicePttEnabled) =>
                      setSettingsDraft({ ...settingsDraft, voicePttEnabled })
                    }
                  />
                </div>
              </section>

              {/* 4. Safety & Moderation */}
              <section className="rounded-xl border border-white/10 bg-[#11161E] p-6 space-y-1">
                <div className="pb-2">
                  <h3 className="font-display text-sm font-semibold text-white">
                    4. Safety & Protection (সুরক্ষা ও মডারেশন)
                  </h3>
                  <p className="text-xs text-slate-500">
                    লিংক ব্লকার, রিপোর্ট বাটন, বয়স যাচাই, ওয়ার্ড ফিল্টার ও মেসেজ স্প্যাম লিমিট নিয়ন্ত্রণ করুন।
                  </p>
                </div>
                <div className="divide-y divide-white/10">
                  <FeatureToggleRow
                    label="Auto Link Blocker (লিংক শেয়ার ব্লকার)"
                    description="ON থাকলে চ্যাটে কোনো ওয়েবসাইট লিংক, ডোমেইন বা শর্ট লিংক পাঠানো যাবে না।"
                    checked={settingsDraft.linkBlockerEnabled}
                    onChange={(linkBlockerEnabled) =>
                      setSettingsDraft({ ...settingsDraft, linkBlockerEnabled })
                    }
                  />
                  <FeatureToggleRow
                    label="Safety Reporting (রিপোর্ট অপশন)"
                    description="চ্যাটের ওপরের ফুল Report বাটন এবং প্রতিটি মেসেজের পাশে থাকা একক Report আইকন চালু/বন্ধ করুন।"
                    checked={settingsDraft.reportingEnabled}
                    onChange={(reportingEnabled) =>
                      setSettingsDraft({ ...settingsDraft, reportingEnabled })
                    }
                  />
                  <FeatureToggleRow
                    label="18+ Age Confirmation (১৮+ সম্মতি বক্স)"
                    description="চ্যাট শুরু করার আগে ব্যবহারকারীকে ১৮+ নিশ্চিতকরণ বক্সে টিক দিতে হবে।"
                    checked={settingsDraft.requireAgeGate}
                    onChange={(requireAgeGate) =>
                      setSettingsDraft({ ...settingsDraft, requireAgeGate })
                    }
                  />
                  <FeatureToggleRow
                    label="Word & Scam Filter (ওয়ার্ড ও স্ক্যাম ফিল্টার)"
                    description="নিচে দেওয়া নিষিদ্ধ শব্দগুলো মেসেজে এলে স্বয়ংক্রিয়ভাবে মাস্ক (****) করে দেবে।"
                    checked={settingsDraft.profanityFilterEnabled}
                    onChange={(profanityFilterEnabled) =>
                      setSettingsDraft({ ...settingsDraft, profanityFilterEnabled })
                    }
                  />
                </div>
                <div className="pt-3 grid sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs text-slate-400 mb-1.5">
                      Blocked Words (comma separated, max 50)
                    </label>
                    <textarea
                      rows={2}
                      value={blockedWordsInput}
                      onChange={(e) => setBlockedWordsInput(e.target.value)}
                      className="w-full rounded-lg border border-white/10 bg-[#090C10] px-3.5 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1.5">
                      Max Messages / Minute ({settingsDraft.maxMessagesPerMinute})
                    </label>
                    <input
                      type="range"
                      min={5}
                      max={60}
                      value={settingsDraft.maxMessagesPerMinute}
                      onChange={(e) =>
                        setSettingsDraft({
                          ...settingsDraft,
                          maxMessagesPerMinute: Number(e.target.value),
                        })
                      }
                      className="w-full accent-amber-500 mt-2"
                    />
                    <p className="text-[11px] text-slate-500 mt-1">
                      স্প্যাম প্রতিরোধে প্রতি মিনিটে একজন সর্বোচ্চ কতটি মেসেজ পাঠাতে পারবে।
                    </p>
                  </div>
                </div>
              </section>

              {/* 5. Interface, Effects & Announcement */}
              <section className="rounded-xl border border-white/10 bg-[#11161E] p-6 space-y-1">
                <div className="pb-2">
                  <h3 className="font-display text-sm font-semibold text-white">
                    5. Interface, Effects & Announcement (ডিজাইন ও ঘোষণা)
                  </h3>
                  <p className="text-xs text-slate-500">
                    অ্যানিমেশন ইফেক্ট, সাউন্ড, ভাষা পরিবর্তন বাটন ও ওপরের ঘোষণা ব্যানার নিয়ন্ত্রণ করুন।
                  </p>
                </div>
                <div className="divide-y divide-white/10">
                  <FeatureToggleRow
                    label="Swarm Rebuild Effects (কার্সার রিবিল্ড ইফেক্ট)"
                    description="পেজ লোড, রিফ্রেশ এবং স্ক্রল আপ/ডাউনের সময় মাল্টিপ্লেয়ার কার্সার ওয়্যারফ্রেম ইফেক্ট।"
                    checked={settingsDraft.swarmEffectsEnabled}
                    onChange={(swarmEffectsEnabled) =>
                      setSettingsDraft({ ...settingsDraft, swarmEffectsEnabled })
                    }
                  />
                  <FeatureToggleRow
                    label="Sound Effects (ম্যাচ ও মেসেজ সাউন্ড)"
                    description="নতুন ম্যাচ ও মেসেজ এলে হালকা নোটিফিকেশন সাউন্ড।"
                    checked={settingsDraft.soundEffectsEnabled}
                    onChange={(soundEffectsEnabled) =>
                      setSettingsDraft({ ...settingsDraft, soundEffectsEnabled })
                    }
                  />
                  <FeatureToggleRow
                    label="Language Switcher (EN / বাংলা বাটন)"
                    description="ফুটারে ইংরেজি ও বাংলা ভাষা পরিবর্তনের বাটন দেখাবে বা লুকাবে।"
                    checked={settingsDraft.languageSwitcherEnabled}
                    onChange={(languageSwitcherEnabled) =>
                      setSettingsDraft({ ...settingsDraft, languageSwitcherEnabled })
                    }
                  />
                  <FeatureToggleRow
                    label="Top Announcement Banner (টপ ঘোষণা ব্যানার)"
                    description="হোমপেজের একদম ওপরে নিচের ঘোষণাটি সবার জন্য দেখাবে।"
                    checked={settingsDraft.announcementEnabled}
                    onChange={(announcementEnabled) =>
                      setSettingsDraft({ ...settingsDraft, announcementEnabled })
                    }
                  />
                </div>
                <div className="pt-3">
                  <label className="block text-xs text-slate-400 mb-1.5">Announcement Text</label>
                  <input
                    type="text"
                    maxLength={VALIDATION_LIMITS.announcementMaxLength}
                    value={settingsDraft.announcementText}
                    onChange={(e) =>
                      setSettingsDraft({ ...settingsDraft, announcementText: e.target.value })
                    }
                    placeholder="e.g. Welcome to SCUC.Random.MC — stay safe and respectful."
                    className="w-full rounded-lg border border-white/10 bg-[#090C10] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                  />
                </div>
              </section>

              <div className="sticky bottom-3 sm:bottom-4 z-10 flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#11161E]/95 backdrop-blur px-4 sm:px-5 py-3.5 shadow-xl">
                <p className="text-xs text-slate-400 leading-relaxed">
                  সব পরিবর্তন সেভ করতে Save বাটনে ক্লিক করুন।
                </p>
                <button
                  type="submit"
                  className="w-full sm:w-auto px-5 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm transition-colors whitespace-nowrap shrink-0"
                >
                  Save & Apply Live
                </button>
              </div>
            </form>
          )}

          {/* AUDIT LOGS */}
          {tab === 'logs' && (
            <div className="rounded-xl border border-white/10 bg-[#11161E] overflow-x-auto">
              {logs.length === 0 ? (
                <div className="p-10 text-center text-sm text-slate-400">
                  No moderation actions recorded yet.
                </div>
              ) : (
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-white/10 text-xs text-slate-400">
                    <tr>
                      <th className="py-3 px-4 font-medium">Admin</th>
                      <th className="py-3 px-4 font-medium">Action</th>
                      <th className="py-3 px-4 font-medium">Target</th>
                      <th className="py-3 px-4 font-medium">Details</th>
                      <th className="py-3 px-4 font-medium">Timestamp</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {logs.map((l) => (
                      <tr key={l.id}>
                        <td className="py-3 px-4 text-xs text-slate-300">{l.adminEmail}</td>
                        <td className="py-3 px-4 font-mono text-xs text-amber-400">{l.action}</td>
                        <td className="py-3 px-4 font-mono text-xs text-slate-300">{l.target}</td>
                        <td className="py-3 px-4 text-xs text-slate-400">{l.details}</td>
                        <td className="py-3 px-4 text-xs text-slate-500 tabular-nums">
                          {formatDateTime(l.createdAt)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}

          {/* ADMIN ACCESS */}
          {tab === 'admins' && (
            <div className="space-y-6">
              <form
                onSubmit={handleAddAdmin}
                className="rounded-xl border border-white/10 bg-[#11161E] p-5 space-y-4"
              >
                <div>
                  <h2 className="font-display text-sm font-semibold text-white">
                    Grant Admin Access (Google Email)
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    শুধু গুগল ইমেইল দিলেই সেই ইমেইল দিয়ে লগইন করা ব্যক্তি অ্যাডমিন অ্যাক্সেস পাবেন। Firebase UID দেওয়া সম্পূর্ণ ঐচ্ছিক (optional)।
                  </p>
                </div>

                <div className="grid sm:grid-cols-12 gap-3 items-end">
                  <div className="sm:col-span-4">
                    <label className="block text-xs text-slate-400 mb-1">Google Email *</label>
                    <input
                      type="email"
                      required
                      value={newAdminEmail}
                      onChange={(e) => setNewAdminEmail(e.target.value)}
                      placeholder="moderator@gmail.com"
                      className="w-full rounded-lg border border-white/10 bg-[#090C10] px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-xs text-slate-400 mb-1">Name (Optional)</label>
                    <input
                      type="text"
                      value={newAdminName}
                      onChange={(e) => setNewAdminName(e.target.value)}
                      placeholder="Display name"
                      className="w-full rounded-lg border border-white/10 bg-[#090C10] px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-xs text-slate-400 mb-1">
                      Firebase UID (Optional)
                    </label>
                    <input
                      type="text"
                      value={newAdminUid}
                      onChange={(e) => setNewAdminUid(e.target.value)}
                      placeholder="Leave blank if unknown"
                      className="w-full rounded-lg border border-white/10 bg-[#090C10] px-3 py-2 text-sm font-mono text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <button
                      type="submit"
                      className="w-full py-2 px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-semibold inline-flex items-center justify-center gap-1.5"
                    >
                      <UserPlus className="w-4 h-4" />
                      Add
                    </button>
                  </div>
                </div>
              </form>

              <div className="rounded-xl border border-white/10 bg-[#11161E] divide-y divide-white/5">
                <div className="p-4 flex items-center justify-between gap-4">
                  <div>
                    <div className="text-sm font-medium text-white">{PRIMARY_ADMIN_EMAIL}</div>
                    <div className="text-xs text-slate-400">Primary Owner (protected)</div>
                  </div>
                  <span className="text-xs text-amber-400 font-medium">Owner</span>
                </div>
                {admins.map((a) => (
                  <div key={a.email.toLowerCase()} className="p-4 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-sm font-medium text-white">{a.displayName}</div>
                      <div className="text-xs text-slate-400 font-mono">
                        {a.email} · {a.uid ? `UID: ${a.uid}` : 'Email-only access'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleRemoveAdmin(a)}
                      aria-label={`Remove ${a.email}`}
                      className="p-2 rounded-lg text-slate-400 hover:text-red-400 hover:bg-red-500/10 transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

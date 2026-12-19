import { auth } from '../firebase';
import type { AdminOverviewResponse, LivePost, PlatformSettings } from '../shared/types';

async function adminFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Not signed in');
  }
  const token = await user.getIdToken();
  const res = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(options.headers || {}),
    },
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error || `Request failed (${res.status})`);
  }
  return (await res.json()) as T;
}

export function fetchAdminOverview(): Promise<AdminOverviewResponse> {
  return adminFetch<AdminOverviewResponse>('/api/admin/overview');
}

export function kickSession(sessionHash: string): Promise<{ kicked: boolean; message?: string }> {
  return adminFetch('/api/admin/kick', {
    method: 'POST',
    body: JSON.stringify({ sessionHash }),
  });
}

export function syncBansToServer(sessionHashes: string[]): Promise<{ synced: number }> {
  return adminFetch('/api/admin/sync-bans', {
    method: 'POST',
    body: JSON.stringify({ sessionHashes }),
  });
}

export function syncSettingsToServer(settings: PlatformSettings): Promise<{ ok: boolean }> {
  return adminFetch('/api/admin/sync-settings', {
    method: 'POST',
    body: JSON.stringify({ settings }),
  });
}

export function syncAdminsToServer(emails: string[]): Promise<{ synced: number }> {
  return adminFetch('/api/admin/sync-admins', {
    method: 'POST',
    body: JSON.stringify({ emails }),
  });
}

export function sendLiveBroadcast(message: string): Promise<{ deliveredTo: number }> {
  return adminFetch('/api/admin/broadcast', {
    method: 'POST',
    body: JSON.stringify({ message }),
  });
}

export function hydrateStatsOnServer(payload: {
  totalMessagesAllTime: number;
  totalVisitsAllTime: number;
  totalChatsAllTime: number;
  totalBlockedLinksAllTime: number;
  peakOnlineAllTime: number;
  days: Record<string, { messages: number; visits: number; chats: number; blockedLinks: number; peakOnline: number }>;
}): Promise<{ ok: boolean }> {
  return adminFetch('/api/admin/hydrate-stats', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateLivePostOnServer(post: Partial<LivePost>): Promise<{ ok: boolean; deliveredTo: number; post: LivePost }> {
  return adminFetch('/api/admin/live-post', {
    method: 'POST',
    body: JSON.stringify({ post }),
  });
}

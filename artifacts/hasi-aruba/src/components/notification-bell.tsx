/**
 * NotificationBell — in-app notification bell for providers and admins.
 *
 * Features:
 *  - Polls GET /api/notifications every 60 s while the tab is visible
 *  - Shows unread count badge (capped at 99)
 *  - Click-away dropdown with notification list
 *  - Mark single / all notifications as read
 *  - One-time push permission prompt (stored in localStorage)
 */
import { useState, useEffect, useRef, useCallback } from 'react';
import { Bell, CheckCheck, BellOff, X, ExternalLink } from 'lucide-react';
import { Link } from 'wouter';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { customFetch } from '@workspace/api-client-react';
import { formatDistanceToNow } from 'date-fns';

// ─── Types ────────────────────────────────────────────────────────────────────

interface NotificationItem {
  id: string;
  title: string;
  body: string;
  linkPath: string | null;
  isRead: boolean;
  createdAt: string;
}

interface NotificationsResponse {
  notifications: NotificationItem[];
}

// ─── API helpers (hand-crafted to avoid re-generating the full client) ────────

const fetchNotifications = (): Promise<NotificationsResponse> =>
  customFetch<NotificationsResponse>('/api/notifications');

const markOneRead = (id: string): Promise<{ ok: boolean }> =>
  customFetch<{ ok: boolean }>(`/api/notifications/${id}/read`, { method: 'PATCH' });

const markAllRead = (): Promise<{ ok: boolean }> =>
  customFetch<{ ok: boolean }>('/api/notifications/read-all', { method: 'PATCH' });

const savePushSub = (sub: { endpoint: string; p256dh: string; auth: string }): Promise<{ ok: boolean }> =>
  customFetch<{ ok: boolean }>('/api/notifications/subscribe', {
    method: 'POST',
    body: JSON.stringify(sub),
    headers: { 'Content-Type': 'application/json' },
  });

const fetchVapidKey = (): Promise<{ vapidPublicKey: string | null }> =>
  customFetch<{ vapidPublicKey: string | null }>('/api/notifications/vapid-public-key');

// ─── Push helpers ─────────────────────────────────────────────────────────────

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

const PUSH_PREF_KEY = 'hasi_push_pref'; // 'subscribed' | 'dismissed'

// ─── Component ────────────────────────────────────────────────────────────────

interface NotificationBellProps {
  recipientType: 'provider' | 'admin';
}

export function NotificationBell({ recipientType }: NotificationBellProps) {
  const [open, setOpen] = useState(false);
  const [pushPref, setPushPref] = useState<string | null>(null);
  const [pushLoading, setPushLoading] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const qc = useQueryClient();

  // Load push preference from localStorage on mount
  useEffect(() => {
    setPushPref(localStorage.getItem(PUSH_PREF_KEY));
  }, []);

  // Poll notifications every 60 s while visible
  const { data, isLoading } = useQuery({
    queryKey: ['notifications'],
    queryFn: fetchNotifications,
    refetchInterval: 60_000,
    staleTime: 30_000,
  });

  const notifications = data?.notifications ?? [];
  const unreadCount = notifications.filter((n) => !n.isRead).length;
  const badgeCount = Math.min(unreadCount, 99);

  // Close dropdown on outside click
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  // ─── Mutations ──────────────────────────────────────────────────────────────

  const { mutate: doMarkOne } = useMutation({
    mutationFn: markOneRead,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
  });

  const { mutate: doMarkAll, isPending: markingAll } = useMutation({
    mutationFn: markAllRead,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }),
  });

  // ─── Push subscription ──────────────────────────────────────────────────────

  const handleEnablePush = useCallback(async () => {
    if (!('Notification' in window) || !('serviceWorker' in navigator)) return;
    setPushLoading(true);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        localStorage.setItem(PUSH_PREF_KEY, 'dismissed');
        setPushPref('dismissed');
        return;
      }

      const { vapidPublicKey } = await fetchVapidKey();
      if (!vapidPublicKey) return;

      const reg = await navigator.serviceWorker.ready;
      const subscription = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey).buffer as ArrayBuffer,
      });

      const json = subscription.toJSON();
      if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) return;

      await savePushSub({ endpoint: json.endpoint, p256dh: json.keys.p256dh, auth: json.keys.auth });

      localStorage.setItem(PUSH_PREF_KEY, 'subscribed');
      setPushPref('subscribed');
    } catch (err) {
      console.warn('Push subscription failed:', err);
    } finally {
      setPushLoading(false);
    }
  }, []);

  const showPushPrompt =
    pushPref !== 'subscribed' &&
    pushPref !== 'dismissed' &&
    'Notification' in window &&
    Notification.permission !== 'denied';

  // ─── Render ─────────────────────────────────────────────────────────────────

  return (
    <div className="relative" ref={dropdownRef}>
      {/* Bell button */}
      <button
        onClick={() => setOpen((v) => !v)}
        aria-label="Notifications"
        className="relative flex items-center justify-center h-8 w-8 rounded-lg text-sidebar-foreground/70 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground transition-colors"
      >
        <Bell className="h-4 w-4" />
        {badgeCount > 0 && (
          <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-secondary px-0.5 text-[9px] font-bold text-white leading-none">
            {badgeCount}
          </span>
        )}
      </button>

      {/* Dropdown */}
      {open && (
        <div className="absolute right-0 top-10 z-50 w-80 rounded-xl border border-border bg-card shadow-xl overflow-hidden">
          {/* Header */}
          <div className="flex items-center justify-between px-4 py-3 border-b border-border">
            <span className="text-sm font-semibold text-foreground">Notifications</span>
            <div className="flex items-center gap-1">
              {unreadCount > 0 && (
                <button
                  onClick={() => doMarkAll()}
                  disabled={markingAll}
                  className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors px-2 py-1 rounded-md hover:bg-muted"
                  title="Mark all as read"
                >
                  <CheckCheck className="h-3 w-3" />
                  <span>All read</span>
                </button>
              )}
              <button
                onClick={() => setOpen(false)}
                className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Push prompt */}
          {showPushPrompt && (
            <div className="flex items-center justify-between gap-2 px-4 py-2.5 bg-secondary/10 border-b border-border">
              <div className="flex items-center gap-2 min-w-0">
                <Bell className="h-3.5 w-3.5 text-secondary shrink-0" />
                <span className="text-xs text-foreground/80 truncate">Get push notifications</span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  onClick={handleEnablePush}
                  disabled={pushLoading}
                  className="text-xs font-medium text-secondary hover:text-secondary/80 transition-colors"
                >
                  {pushLoading ? 'Enabling…' : 'Enable'}
                </button>
                <button
                  onClick={() => {
                    localStorage.setItem(PUSH_PREF_KEY, 'dismissed');
                    setPushPref('dismissed');
                  }}
                  className="text-xs text-muted-foreground hover:text-foreground transition-colors"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            </div>
          )}

          {/* Notification list */}
          <div className="max-h-80 overflow-y-auto">
            {isLoading ? (
              <div className="py-8 text-center text-xs text-muted-foreground">Loading…</div>
            ) : notifications.length === 0 ? (
              <div className="py-8 text-center">
                <BellOff className="h-6 w-6 text-muted-foreground/40 mx-auto mb-2" />
                <p className="text-xs text-muted-foreground">No notifications yet</p>
              </div>
            ) : (
              notifications.map((n) => (
                <NotificationRow
                  key={n.id}
                  notification={n}
                  onMarkRead={() => doMarkOne(n.id)}
                  onNavigate={() => setOpen(false)}
                />
              ))
            )}
          </div>

          {/* Push subscribed footer */}
          {pushPref === 'subscribed' && (
            <div className="px-4 py-2 border-t border-border flex items-center gap-1.5 text-[10px] text-muted-foreground">
              <Bell className="h-3 w-3" />
              Push notifications on
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ─── Single notification row ──────────────────────────────────────────────────

function NotificationRow({
  notification: n,
  onMarkRead,
  onNavigate,
}: {
  notification: NotificationItem;
  onMarkRead: () => void;
  onNavigate: () => void;
}) {
  const timeAgo = (() => {
    try { return formatDistanceToNow(new Date(n.createdAt), { addSuffix: true }); }
    catch { return ''; }
  })();

  const handleClick = () => {
    if (!n.isRead) onMarkRead();
    onNavigate();
  };

  const inner = (
    <div
      className={[
        'flex gap-3 px-4 py-3 border-b border-border/50 last:border-0 hover:bg-muted/50 transition-colors cursor-pointer',
        !n.isRead ? 'bg-secondary/5' : '',
      ].join(' ')}
    >
      {/* Unread dot */}
      <div className="mt-1.5 shrink-0">
        {!n.isRead ? (
          <div className="h-2 w-2 rounded-full bg-secondary" />
        ) : (
          <div className="h-2 w-2 rounded-full bg-transparent" />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <p className={['text-xs font-medium leading-snug', n.isRead ? 'text-foreground/70' : 'text-foreground'].join(' ')}>
          {n.title}
        </p>
        <p className="text-xs text-muted-foreground mt-0.5 leading-snug">{n.body}</p>
        <p className="text-[10px] text-muted-foreground/60 mt-1">{timeAgo}</p>
      </div>
      {n.linkPath && <ExternalLink className="h-3 w-3 text-muted-foreground/40 shrink-0 mt-1" />}
    </div>
  );

  if (n.linkPath) {
    return (
      <Link href={n.linkPath} onClick={handleClick}>
        {inner}
      </Link>
    );
  }
  return <div onClick={handleClick}>{inner}</div>;
}

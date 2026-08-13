/**
 * NotificationBell — in-app notification bell for providers and admins.
 *
 * Features:
 *  - Polls GET /api/notifications every 60 s while the tab is visible
 *  - Shows unread count badge (capped at 99)
 *  - Click-away dropdown with notification list
 *  - Mark single / all notifications as read
 *  - Push enable/disable via shared usePushNotifications hook
 */
import { useState, useEffect, useRef } from 'react';
import { Bell, CheckCheck, BellOff, BellRing, X, ExternalLink } from 'lucide-react';
import { Link } from 'wouter';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { customFetch } from '@workspace/api-client-react';
import { formatDistanceToNow } from 'date-fns';
import { useI18n } from '@/contexts/i18n-context';
import type { PushState } from '@/hooks/use-push-notifications';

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

// ─── API helpers ──────────────────────────────────────────────────────────────

const fetchNotifications = (): Promise<NotificationsResponse> =>
  customFetch<NotificationsResponse>('/api/notifications');

const markOneRead = (id: string): Promise<{ ok: boolean }> =>
  customFetch<{ ok: boolean }>(`/api/notifications/${id}/read`, { method: 'PATCH' });

const markAllRead = (): Promise<{ ok: boolean }> =>
  customFetch<{ ok: boolean }>('/api/notifications/read-all', { method: 'PATCH' });

// ─── Component ────────────────────────────────────────────────────────────────

interface NotificationBellProps {
  recipientType: 'provider' | 'admin';
  /** Shared push state from the parent layout — keeps all bells in sync. */
  push: PushState;
}

export function NotificationBell({ push }: NotificationBellProps) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [enabling, setEnabling] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [dropdownStyle, setDropdownStyle] = useState<React.CSSProperties>({});
  const qc = useQueryClient();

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

  // Sync unread count to the OS app-icon badge (PWA installed on Android/desktop)
  useEffect(() => {
    if (!('setAppBadge' in navigator)) return;
    if (unreadCount > 0) {
      navigator.setAppBadge(unreadCount).catch(() => {});
    } else {
      navigator.clearAppBadge().catch(() => {});
    }
  }, [unreadCount]);

  // Close dropdown on outside click
  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (
        dropdownRef.current && !dropdownRef.current.contains(e.target as Node) &&
        buttonRef.current && !buttonRef.current.contains(e.target as Node)
      ) {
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

  // ─── Push enable handler ─────────────────────────────────────────────────

  const handleEnable = async () => {
    setEnabling(true);
    await push.handleEnable();
    setEnabling(false);
  };

  // ─── Render ─────────────────────────────────────────────────────────────────

  const handleToggle = () => {
    if (!open && buttonRef.current) {
      const rect = buttonRef.current.getBoundingClientRect();
      const panelWidth = 320; // w-80
      // Align right edge of panel with right edge of button, but clamp to viewport
      const left = Math.max(8, Math.min(rect.right - panelWidth, window.innerWidth - panelWidth - 8));
      setDropdownStyle({ position: 'fixed', top: rect.bottom + 8, left });
    }
    setOpen((v) => !v);
  };

  return (
    <div className="relative">
      {/* Bell button */}
      <button
        ref={buttonRef}
        onClick={handleToggle}
        aria-label={t('push.notifications')}
        className="relative flex items-center justify-center h-8 w-8 rounded-lg text-sidebar-foreground/70 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground transition-colors"
      >
        <Bell className="h-4 w-4" />
        {badgeCount > 0 && (
          <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-secondary px-0.5 text-[9px] font-bold text-white leading-none">
            {badgeCount}
          </span>
        )}
      </button>

      {/* Dropdown — rendered with fixed positioning so it never clips against the sidebar */}
      {open && (
        <div ref={dropdownRef} style={dropdownStyle} className="z-50 w-80 rounded-xl border border-border bg-card shadow-xl overflow-hidden">
          {/* Header */}
          <div className="flex items-center justify-between px-4 py-3 border-b border-border">
            <span className="text-sm font-semibold text-foreground">{t('push.notifications')}</span>
            <div className="flex items-center gap-1">
              {unreadCount > 0 && (
                <button
                  onClick={() => doMarkAll()}
                  disabled={markingAll}
                  className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground transition-colors px-2 py-1 rounded-md hover:bg-muted"
                  title={t('push.markAllRead')}
                >
                  <CheckCheck className="h-3 w-3" />
                  <span>{t('push.allRead')}</span>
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

          {/* Push prompt (shown when not subscribed, not dismissed, not denied) */}
          {push.showPrompt && (
            <div className="flex items-center justify-between gap-2 px-4 py-2.5 bg-secondary/10 border-b border-border">
              <div className="flex items-center gap-2 min-w-0">
                <Bell className="h-3.5 w-3.5 text-secondary shrink-0" />
                <span className="text-xs text-foreground/80 truncate">{t('push.getPush')}</span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  onClick={handleEnable}
                  disabled={enabling || push.isLoading}
                  className="text-xs font-medium text-secondary hover:text-secondary/80 transition-colors disabled:opacity-60"
                >
                  {enabling || push.isLoading ? t('push.enabling') : t('push.enable')}
                </button>
                <button
                  onClick={push.handleDismiss}
                  className="text-xs text-muted-foreground hover:text-foreground transition-colors"
                  title={t('push.notNow')}
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            </div>
          )}

          {/* Blocked message (permission denied) */}
          {push.permissionDenied && !push.isSubscribed && (
            <div className="flex items-start gap-2 px-4 py-2.5 bg-muted/50 border-b border-border">
              <BellOff className="h-3.5 w-3.5 text-muted-foreground shrink-0 mt-0.5" />
              <p className="text-xs text-muted-foreground leading-snug">{t('push.blocked')}</p>
            </div>
          )}

          {/* Notification list */}
          <div className="max-h-80 overflow-y-auto">
            {isLoading ? (
              <div className="py-8 text-center text-xs text-muted-foreground">{t('push.loading')}</div>
            ) : notifications.length === 0 ? (
              <div className="py-8 text-center">
                <BellOff className="h-6 w-6 text-muted-foreground/40 mx-auto mb-2" />
                <p className="text-xs text-muted-foreground">{t('push.empty')}</p>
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

          {/* Footer: subscribed state with disable option */}
          {push.isSubscribed && (
            <div className="px-4 py-2.5 border-t border-border flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
                <BellRing className="h-3 w-3" />
                <span>{t('push.on')}</span>
              </div>
              <button
                onClick={push.handleDisable}
                disabled={push.isLoading}
                className="text-[10px] text-muted-foreground hover:text-destructive transition-colors disabled:opacity-60"
              >
                {push.isLoading ? t('push.disabling') : t('push.disable')}
              </button>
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

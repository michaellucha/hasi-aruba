/**
 * /org/notifications — List of org notifications with mark-as-read.
 */
import { useState, useEffect, useCallback } from 'react';
import { useLocation } from 'wouter';
import { OrgLayout } from '@/components/org/org-layout';
import { useOrgAuth } from '@/contexts/org-auth-context';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Loader2, Bell, CheckCheck, AlertCircle, RefreshCcw } from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';
import { usePushNotifications } from '@/hooks/use-push-notifications';

const API = import.meta.env.BASE_URL.replace(/\/$/, '');

interface OrgNotification {
  id: string;
  type: string;
  title: string;
  body: string | null;
  isRead: boolean;
  createdAt: string;
  linkPath: string | null;
}

function relativeTime(iso: string): string {
  try { return formatDistanceToNow(new Date(iso), { addSuffix: true }); } catch { return ''; }
}

export default function OrgNotificationsPage() {
  const { token, logout } = useOrgAuth();
  const [, setLocation] = useLocation();
  const [notifications, setNotifications] = useState<OrgNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  const push = usePushNotifications();

  const authHeaders = { Authorization: `Bearer ${token}` };

  const fetchNotifications = useCallback(() => {
    if (!token) return;
    setLoading(true);
    setError(false);
    fetch(`${API}/api/org/notifications`, { headers: authHeaders })
      .then(async r => {
        if (r.status === 401 || r.status === 403) {
          logout();
          return;
        }
        if (!r.ok) throw new Error('Failed to load notifications');
        return r.json();
      })
      .then((data: unknown) => setNotifications(Array.isArray(data) ? data as OrgNotification[] : []))
      .catch(() => setError(true))
      .finally(() => setLoading(false));
  }, [token, logout]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { fetchNotifications(); }, [fetchNotifications]);

  const markRead = async (id: string) => {
    try {
      await fetch(`${API}/api/org/notifications/${id}/read`, {
        method: 'PATCH',
        headers: authHeaders,
        keepalive: true,
      });
      setNotifications(prev => prev.map(n => n.id === id ? { ...n, isRead: true } : n));
    } catch {
      // Background action, fail silently
    }
  };

  const markAllRead = async () => {
    const unread = notifications.filter(n => !n.isRead);
    await Promise.all(unread.map(n => markRead(n.id)));
  };

  const unreadCount = notifications.filter(n => !n.isRead).length;

  return (
    <OrgLayout title="Notifications" maxWidth="max-w-3xl">
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200/80">
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-[#062B4F]">Notifications</h1>
            {unreadCount > 0 ? (
              <p className="text-xs font-semibold text-amber-700 mt-0.5">{unreadCount} unread update{unreadCount !== 1 ? 's' : ''}</p>
            ) : (
              <p className="text-xs sm:text-sm text-slate-600 mt-0.5">Real-time alerts and operational status changes.</p>
            )}
          </div>
          {unreadCount > 0 && (
            <Button variant="outline" size="sm" className="gap-2 font-semibold text-xs bg-white" onClick={markAllRead}>
              <CheckCheck className="h-4 w-4 text-emerald-600" /> <span>Mark all as read</span>
            </Button>
          )}
        </div>

        {/* Push notifications prompt */}
        {push.supported && !push.isSubscribed && !push.permissionDenied && (
          <div className="bg-primary/5 border border-primary/20 rounded-lg p-4 mb-6 flex flex-col sm:flex-row gap-4 items-start sm:items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 rounded-full bg-primary/10 text-primary flex items-center justify-center shrink-0">
                <Bell className="h-5 w-5" />
              </div>
              <div>
                <p className="font-medium text-sm text-foreground">Enable Push Notifications</p>
                <p className="text-xs text-muted-foreground mt-0.5">Get instantly notified when requests are updated.</p>
              </div>
            </div>
            <Button size="sm" onClick={push.handleEnable} disabled={push.isLoading} className="shrink-0 w-full sm:w-auto">
              {push.isLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Enable'}
            </Button>
          </div>
        )}

        {loading ? (
          <div className="flex justify-center py-16">
            <Loader2 className="h-7 w-7 animate-spin text-primary" />
          </div>
        ) : error ? (
           <Card className="border-dashed">
             <CardContent className="py-12 text-center flex flex-col items-center">
               <AlertCircle className="h-10 w-10 text-muted-foreground/40 mb-3" />
               <p className="font-medium mb-1 text-foreground">Failed to load notifications</p>
               <p className="text-sm text-muted-foreground mb-4">
                 Please check your connection and try again.
               </p>
               <Button variant="outline" onClick={fetchNotifications} className="gap-2">
                 <RefreshCcw className="h-4 w-4" /> Retry
               </Button>
             </CardContent>
           </Card>
        ) : notifications.length === 0 ? (
          <Card className="border-dashed bg-muted/10">
            <CardContent className="py-12 text-center">
              <Bell className="h-10 w-10 mx-auto text-muted-foreground/40 mb-3" />
              <p className="font-medium mb-1 text-foreground">No notifications</p>
              <p className="text-sm text-muted-foreground">You're all caught up!</p>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-2">
            {notifications.map(n => (
              <Card
                key={n.id}
                className={`transition-all cursor-pointer hover:shadow-sm border-l-[3px] ${!n.isRead ? 'border-l-primary bg-primary/5' : 'border-l-transparent bg-background'}`}
                onClick={() => {
                   if (!n.isRead) void markRead(n.id);
                   if (n.linkPath) setLocation(n.linkPath);
                }}
              >
                <CardContent className="p-4 flex items-start gap-3">
                  <div
                    className={`h-2.5 w-2.5 rounded-full mt-1.5 shrink-0 ${!n.isRead ? 'bg-primary' : 'bg-transparent'}`}
                  />
                  <div className="flex-1 min-w-0">
                    <p className={`text-[15px] font-medium leading-tight ${n.isRead ? 'text-muted-foreground' : 'text-foreground'}`}>
                      {n.title}
                    </p>
                    {n.body && (
                      <p className={`text-sm mt-1 ${n.isRead ? 'text-muted-foreground/80' : 'text-muted-foreground'}`}>{n.body}</p>
                    )}
                    <p className="text-[11px] font-medium text-muted-foreground mt-2 uppercase tracking-wider">{relativeTime(n.createdAt)}</p>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>
    </OrgLayout>
  );
}

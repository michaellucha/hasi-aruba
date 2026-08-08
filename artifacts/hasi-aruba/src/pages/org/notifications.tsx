/**
 * /org/notifications — List of org notifications with mark-as-read.
 */
import { useState, useEffect } from 'react';
import { OrgLayout } from '@/components/org/org-layout';
import { useOrgAuth } from '@/contexts/org-auth-context';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Loader2, Bell, CheckCheck } from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';

const API = import.meta.env.BASE_URL.replace(/\/$/, '');

interface OrgNotification {
  id: string;
  type: string;
  title: string;
  body: string | null;
  isRead: boolean;
  createdAt: string;
  linkUrl: string | null;
}

function relativeTime(iso: string): string {
  try { return formatDistanceToNow(new Date(iso), { addSuffix: true }); } catch { return ''; }
}

export default function OrgNotificationsPage() {
  const { token } = useOrgAuth();
  const [notifications, setNotifications] = useState<OrgNotification[]>([]);
  const [loading, setLoading] = useState(true);

  const authHeaders = { Authorization: `Bearer ${token}` };

  const fetchNotifications = () =>
    fetch(`${API}/api/org/notifications`, { headers: authHeaders })
      .then(r => r.ok ? r.json() : [])
      .then((data: unknown) => setNotifications(Array.isArray(data) ? data as OrgNotification[] : []))
      .finally(() => setLoading(false));

  useEffect(() => { if (token) void fetchNotifications(); }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  const markRead = async (id: string) => {
    await fetch(`${API}/api/org/notifications/${id}/read`, {
      method: 'PATCH',
      headers: authHeaders,
    });
    setNotifications(prev => prev.map(n => n.id === id ? { ...n, isRead: true } : n));
  };

  const markAllRead = async () => {
    const unread = notifications.filter(n => !n.isRead);
    await Promise.all(unread.map(n => markRead(n.id)));
  };

  const unreadCount = notifications.filter(n => !n.isRead).length;

  return (
    <OrgLayout title="Notifications">
      <div className="container mx-auto px-4 sm:px-6 max-w-2xl py-6">
        <div className="flex items-center justify-between mb-5">
          <div>
            <h1 className="font-display text-xl font-bold" style={{ color: '#062B4F' }}>Notifications</h1>
            {unreadCount > 0 && (
              <p className="text-xs text-muted-foreground mt-0.5">{unreadCount} unread</p>
            )}
          </div>
          {unreadCount > 0 && (
            <Button variant="outline" size="sm" className="gap-1.5" onClick={markAllRead}>
              <CheckCheck className="h-3.5 w-3.5" /> Mark all read
            </Button>
          )}
        </div>

        {loading ? (
          <div className="flex justify-center py-16">
            <Loader2 className="h-7 w-7 animate-spin" style={{ color: '#10A6A6' }} />
          </div>
        ) : notifications.length === 0 ? (
          <Card className="border-dashed">
            <CardContent className="py-12 text-center">
              <Bell className="h-10 w-10 mx-auto text-muted-foreground mb-3" />
              <p className="font-medium mb-1">No notifications</p>
              <p className="text-sm text-muted-foreground">You're all caught up!</p>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-2">
            {notifications.map(n => (
              <Card
                key={n.id}
                className={`transition-colors cursor-pointer hover:shadow-sm ${!n.isRead ? 'border-l-2' : ''}`}
                style={!n.isRead ? { borderLeftColor: '#10A6A6' } : {}}
                onClick={() => {
                  if (!n.isRead) void markRead(n.id);
                  if (n.linkUrl) window.location.href = n.linkUrl;
                }}
              >
                <CardContent className="p-4 flex items-start gap-3">
                  <div
                    className={`h-2 w-2 rounded-full mt-1.5 shrink-0 ${n.isRead ? 'bg-muted-foreground/20' : ''}`}
                    style={!n.isRead ? { background: '#10A6A6' } : {}}
                  />
                  <div className="flex-1 min-w-0">
                    <p className={`text-sm font-medium ${n.isRead ? 'text-muted-foreground' : ''}`}>
                      {n.title}
                    </p>
                    {n.body && (
                      <p className="text-xs text-muted-foreground mt-0.5">{n.body}</p>
                    )}
                    <p className="text-[10px] text-muted-foreground mt-1">{relativeTime(n.createdAt)}</p>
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

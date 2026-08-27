import { ReactNode, useEffect, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { useI18n } from '@/contexts/i18n-context';
import { useAuth } from '@/contexts/auth-context';
import { Button } from '@/components/ui/button';
import {
  LayoutDashboard,
  FileText,
  Users,
  Briefcase,
  Star,
  Receipt,
  MessageSquare,
  Inbox,
  FileSearch,
  Settings,
  DollarSign,
  FolderOpen,
  MapPin,
  Mail,
  LogOut,
  Menu,
  Handshake,
  Flag,
  Cloud,
} from 'lucide-react';
import { NotificationBell } from '@/components/notification-bell';
import { PageHead } from '@/components/PageHead';
import { PushOnboardingBanner } from '@/components/push-onboarding-banner';
import { usePushNotifications } from '@/hooks/use-push-notifications';
import { Sheet, SheetContent, SheetTrigger } from '@/components/ui/sheet';

const API = import.meta.env.BASE_URL.replace(/\/$/, '');

/** Polls /api/admin/conversations/unread-count every 30s and returns the total. */
function useAdminUnreadCount(token: string | null) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!token) return;
    const headers = { Authorization: `Bearer ${token}` };
    const poll = async () => {
      try {
        const res = await fetch(`${API}/api/admin/conversations/unread-count`, { headers });
        if (res.ok) {
          const j = await res.json() as { unreadCount: number };
          setCount(j.unreadCount ?? 0);
        }
      } catch { /* silent */ }
    };
    void poll();
    const id = setInterval(poll, 30_000);
    return () => clearInterval(id);
  }, [token]);
  return count;
}

interface AdminLayoutProps {
  children: ReactNode;
}

export function AdminLayout({ children }: AdminLayoutProps) {
  const [location] = useLocation();
  const { t } = useI18n();
  const { logout, token } = useAuth();

  // Single shared push state — all bells and the banner stay in sync
  const push = usePushNotifications();

  // Unread message count for the Messages nav badge
  const unreadCount = useAdminUnreadCount(token);

  const navGroups = [
    {
      label: 'Operations',
      items: [
        { name: t('admin.dashboard'),   href: '/admin',                  icon: LayoutDashboard },
        { name: t('admin.requests'),    href: '/admin/requests',          icon: FileText        },
        { name: t('admin.providers'),   href: '/admin/providers',         icon: Users           },
        { name: t('admin.jobs'),        href: '/admin/jobs',              icon: Briefcase       },
        { name: t('admin.reviews'),     href: '/admin/reviews',           icon: Star            },
        { name: t('admin.statements'),  href: '/admin/statements',        icon: Receipt         },
        { name: t('admin.billing'),     href: '/admin/billing',           icon: DollarSign      },
      ],
    },
    {
      label: 'Communications',
      items: [
        { name: 'Messages',                   href: '/admin/messages',             icon: Inbox,        badge: unreadCount || undefined },
        { name: t('admin.whatsapp'),          href: '/admin/whatsapp-queue',       icon: MessageSquare },
        { name: t('admin.emails'),            href: '/admin/email-outbox',         icon: Mail          },
        { name: t('admin.reportedMessages'),  href: '/admin/reported-messages',    icon: Flag          },
        { name: t('admin.audit'),             href: '/admin/audit-logs',           icon: FileSearch    },
      ],
    },
    {
      label: 'Property Operations',
      items: [
        { name: t('admin.direct'),          href: '/admin/direct',                  icon: Handshake       },
        { name: t('admin.directOrgs'),      href: '/admin/direct/client-orgs',      icon: Users           },
        { name: t('admin.directInvoices'),  href: '/admin/direct/invoices',         icon: Receipt         },
        { name: 'Lucha Properties',         href: '/admin/properties/lucha',        icon: MapPin          },
        { name: 'Hostfully',                href: '/admin/hostfully',               icon: Cloud           },
        { name: 'Hostfully Reviews',        href: '/admin/hostfully/reviews',       icon: Star            },
      ],
    },
    {
      label: 'Configuration',
      items: [
        { name: t('admin.settings'),    href: '/admin/settings',          icon: Settings        },
        { name: t('admin.pricing'),     href: '/admin/pricing',           icon: DollarSign      },
        { name: t('admin.categories'),  href: '/admin/categories',        icon: FolderOpen      },
        { name: t('admin.areas'),       href: '/admin/areas',             icon: MapPin          },
      ],
    },
  ];

  const isActive = (href: string) =>
    href === '/admin' ? location === '/admin' : location.startsWith(href);

  const NavContent = () => (
    <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
      {/* Logo */}
      <div className="flex items-center gap-3 px-5 py-5 border-b border-sidebar-border">
        <Link href="/" className="flex items-center gap-3 min-w-0 flex-1">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-sidebar-primary shrink-0">
            <span className="font-display text-base font-bold text-sidebar-primary-foreground">H</span>
          </div>
          <div className="min-w-0">
            <div className="font-display text-sm font-bold text-sidebar-foreground leading-tight truncate">
              Hasi Aruba
            </div>
            <div className="text-[10px] text-sidebar-foreground/50 font-medium uppercase tracking-widest leading-tight">
              Admin Portal
            </div>
          </div>
        </Link>
        <div className="shrink-0">
          <NotificationBell recipientType="admin" push={push} />
        </div>
      </div>

      {/* Nav groups */}
      <nav className="flex-1 overflow-y-auto py-3 space-y-4">
        {navGroups.map((group) => (
          <div key={group.label}>
            <p className="px-5 mb-1 text-[10px] font-semibold uppercase tracking-widest text-sidebar-foreground/40">
              {group.label}
            </p>
            <div className="space-y-0.5 px-2">
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = isActive(item.href);
                const badge = (item as { badge?: number }).badge;
                return (
                  <Link key={item.href} href={item.href}>
                    <button
                      className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium transition-colors ${
                        active
                          ? 'bg-sidebar-accent text-sidebar-accent-foreground'
                          : 'text-sidebar-foreground/70 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground'
                      }`}
                    >
                      <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-sidebar-primary' : ''}`} />
                      <span className="truncate">{item.name}</span>
                      {badge != null && badge > 0 ? (
                        <span className="ml-auto flex h-4 min-w-4 px-1 items-center justify-center rounded-full bg-primary text-[10px] font-bold text-primary-foreground shrink-0">
                          {badge > 99 ? '99+' : badge}
                        </span>
                      ) : active ? (
                        <span className="ml-auto h-1.5 w-1.5 rounded-full bg-sidebar-primary shrink-0" />
                      ) : null}
                    </button>
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      {/* Footer */}
      <div className="px-2 py-3 border-t border-sidebar-border">
        <button
          onClick={() => { logout(); window.location.href = '/'; }}
          className="w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm font-medium text-sidebar-foreground/60 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground transition-colors"
        >
          <LogOut className="h-4 w-4 shrink-0" />
          <span>Sign out</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-background">
      <PageHead noIndex title="Admin Portal | Hasi Aruba" />
      {/* Mobile top bar */}
      <div className="lg:hidden sticky top-0 z-40 flex h-14 items-center gap-3 border-b bg-sidebar px-4">
        <Sheet>
          <SheetTrigger asChild>
            <Button variant="ghost" size="icon" className="text-sidebar-foreground hover:bg-sidebar-accent">
              <Menu className="h-5 w-5" />
            </Button>
          </SheetTrigger>
          <SheetContent side="left" className="w-64 p-0 border-r-0">
            <NavContent />
          </SheetContent>
        </Sheet>
        <div className="flex items-center gap-2">
          <div className="h-6 w-6 rounded-md bg-sidebar-primary flex items-center justify-center">
            <span className="font-display text-xs font-bold text-sidebar-primary-foreground">H</span>
          </div>
          <span className="font-display text-sm font-bold text-sidebar-foreground">Hasi Admin</span>
        </div>
        <div className="ml-auto">
          <NotificationBell recipientType="admin" push={push} />
        </div>
      </div>

      {/* Desktop sidebar */}
      <div className="hidden lg:fixed lg:inset-y-0 lg:flex lg:w-60 lg:flex-col border-r border-sidebar-border shadow-sm">
        <NavContent />
      </div>

      {/* Page content */}
      <div className="lg:pl-60">
        {/* Push onboarding banner — shown until subscribed or dismissed */}
        <PushOnboardingBanner recipientType="admin" push={push} />
        <main className="p-4 sm:p-6 lg:p-8 max-w-7xl">{children}</main>
      </div>
    </div>
  );
}

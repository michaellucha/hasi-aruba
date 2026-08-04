import { ReactNode } from 'react';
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
} from 'lucide-react';
import { NotificationBell } from '@/components/notification-bell';
import { PageHead } from '@/components/PageHead';
import { PushOnboardingBanner } from '@/components/push-onboarding-banner';
import { usePushNotifications } from '@/hooks/use-push-notifications';
import { Sheet, SheetContent, SheetTrigger } from '@/components/ui/sheet';

interface AdminLayoutProps {
  children: ReactNode;
}

export function AdminLayout({ children }: AdminLayoutProps) {
  const [location] = useLocation();
  const { t } = useI18n();
  const { logout } = useAuth();

  // Single shared push state — all bells and the banner stay in sync
  const push = usePushNotifications();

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
        { name: t('admin.whatsapp'),          href: '/admin/whatsapp-queue',       icon: MessageSquare },
        { name: t('admin.emails'),            href: '/admin/email-outbox',         icon: Mail          },
        { name: t('admin.reportedMessages'),  href: '/admin/reported-messages',    icon: Flag          },
        { name: t('admin.audit'),             href: '/admin/audit-logs',           icon: FileSearch    },
      ],
    },
    {
      label: 'Hasi Direct',
      items: [
        { name: t('admin.direct'),          href: '/admin/direct',                icon: Handshake       },
        { name: t('admin.directOrgs'),      href: '/admin/direct/client-orgs',    icon: Users           },
        { name: t('admin.directInvoices'),  href: '/admin/direct/invoices',       icon: Receipt         },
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
                      {active && (
                        <span className="ml-auto h-1.5 w-1.5 rounded-full bg-sidebar-primary shrink-0" />
                      )}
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

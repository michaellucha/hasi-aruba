import { ReactNode, useEffect, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { useI18n } from '@/contexts/i18n-context';
import { useAuth } from '@/contexts/auth-context';
import { Button } from '@/components/ui/button';
import {
  LayoutDashboard,
  Mail,
  FileText,
  Briefcase,
  FileSpreadsheet,
  DollarSign,
  Receipt,
  Star,
  User,
  LogOut,
  Menu,
  X,
  Handshake,
  MessageSquare,
  TrendingUp,
} from 'lucide-react';
import { useGetMyProviderProfile, useGetProviderDashboardOverview, getGetProviderDashboardOverviewQueryOptions } from '@workspace/api-client-react';
import { PageHead } from '@/components/PageHead';
import { NotificationBell } from '@/components/notification-bell';
import { PushOnboardingBanner } from '@/components/push-onboarding-banner';
import { usePushNotifications } from '@/hooks/use-push-notifications';
import { Sheet, SheetContent, SheetTrigger } from '@/components/ui/sheet';

interface ProviderLayoutProps {
  children: ReactNode;
}

export function ProviderLayout({ children }: ProviderLayoutProps) {
  const [location] = useLocation();
  const { t } = useI18n();
  const { logout, token } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [directPendingCount, setDirectPendingCount] = useState(0);

  // Single shared push state — all bells and the banner stay in sync
  const push = usePushNotifications();

  // Hasi Direct access flag — fetched silently; layout renders regardless
  const { data: profile } = useGetMyProviderProfile();
  const hasDirectApproved = !!(profile as any)?.hasDirectApproved;

  // Direct invitations have their own source of truth and poll independently
  // from marketplace invite counts. This keeps the badge useful on every
  // provider page, including while a provider is working in another section.
  useEffect(() => {
    if (!hasDirectApproved || !token) {
      setDirectPendingCount(0);
      return;
    }

    let active = true;
    const loadDirectSummary = async () => {
      try {
        const response = await fetch('/api/provider/direct/summary', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!response.ok) throw new Error('Unable to load Direct summary');
        const summary = await response.json() as { pendingCount?: number };
        if (active) setDirectPendingCount(Math.max(0, Number(summary.pendingCount ?? 0)));
      } catch {
        // A temporary summary failure must not hide the Direct destination.
      }
    };

    void loadDirectSummary();
    const interval = window.setInterval(loadDirectSummary, 30_000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [hasDirectApproved, token]);

  // Unread chat count — polled every 30 s so the badge stays fresh while the provider is active
  const { data: overview } = useGetProviderDashboardOverview({
    query: { ...getGetProviderDashboardOverviewQueryOptions(), refetchInterval: 30_000 },
  });
  const unreadChat = overview?.unreadChatMessages ?? 0;

  const navigation = [
    { name: t('provider.dashboard'), href: '/provider/dashboard', icon: LayoutDashboard },
    ...(hasDirectApproved ? [
      { name: t('provider.direct'), href: '/provider/direct', icon: Handshake, badge: directPendingCount > 0 ? directPendingCount : undefined },
    ] : []),
    { name: t('provider.invites'), href: '/provider/invites', icon: Mail },
    { name: t('provider.responses'), href: '/provider/responses', icon: FileText },
    { name: t('provider.jobs'), href: '/provider/jobs', icon: Briefcase },
    { name: t('provider.messages'), href: '/provider/messages', icon: MessageSquare, badge: unreadChat > 0 ? unreadChat : undefined },
    { name: t('provider.invoices'), href: '/provider/invoices', icon: FileSpreadsheet },
    { name: t('provider.earnings'), href: '/provider/earnings', icon: TrendingUp },
    { name: t('provider.balance'), href: '/provider/balance', icon: DollarSign },
    { name: t('provider.statements'), href: '/provider/statements', icon: Receipt },
    { name: t('provider.reviews'), href: '/provider/reviews', icon: Star },
    { name: t('provider.profile'), href: '/provider/profile', icon: User },
    ...(hasDirectApproved ? [
      { name: t('provider.directInvoices'), href: '/provider/direct/invoices', icon: Receipt },
    ] : []),
  ];

  const NavContent = ({ onNavigate }: { onNavigate?: () => void }) => (
    <>
      {/* Logo area */}
      <div className="flex items-center gap-3 px-5 py-5 border-b border-sidebar-border">
        <Link href="/" className="flex items-center gap-3 min-w-0 flex-1" onClick={onNavigate}>
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-secondary text-white font-display font-bold text-lg shadow-sm">
            H
          </div>
          <div className="min-w-0">
            <div className="font-display text-base font-bold text-sidebar-foreground leading-tight">Hasi Aruba</div>
            <div className="text-[11px] text-sidebar-foreground/50 font-medium tracking-wide uppercase leading-tight mt-0.5">
              {t('provider.portalLabel')}
            </div>
          </div>
        </Link>
        <div className="shrink-0">
          <NotificationBell recipientType="provider" push={push} />
        </div>
      </div>

      {/* Navigation */}
      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-0.5">
        {navigation.map((item) => {
          const Icon = item.icon;
          const isActive = location === item.href || location.startsWith(item.href + '/');
          return (
            <Link key={item.href} href={item.href} onClick={onNavigate}>
              <div
                className={[
                  'flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-all cursor-pointer',
                  isActive
                    ? 'bg-sidebar-accent text-secondary shadow-sm'
                    : 'text-sidebar-foreground/70 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground',
                ].join(' ')}
              >
                <Icon className={['h-4 w-4 shrink-0', isActive ? 'text-secondary' : ''].join(' ')} />
                <span className="truncate">{item.name}</span>
                <div className="ml-auto flex items-center shrink-0">
                  {(item as any).badge ? (
                    <span className="flex h-4 min-w-[1rem] items-center justify-center rounded-full bg-secondary text-[10px] font-bold text-secondary-foreground px-0.5">
                      {(item as any).badge > 99 ? '99+' : (item as any).badge}
                    </span>
                  ) : isActive ? (
                    <div className="h-1.5 w-1.5 rounded-full bg-secondary" />
                  ) : null}
                </div>
              </div>
            </Link>
          );
        })}
      </nav>

      {/* Logout */}
      <div className="px-3 pb-4 border-t border-sidebar-border pt-3">
        <button
          onClick={() => { logout(); window.location.href = '/'; }}
          className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium text-sidebar-foreground/60 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground transition-all"
        >
          <LogOut className="h-4 w-4 shrink-0" />
          <span>{t('nav.logout')}</span>
        </button>
      </div>
    </>
  );

  return (
    <div className="min-h-screen bg-background">
      <PageHead noIndex title="Provider Portal | Hasi Aruba" />
      {/* Mobile Header */}
      <div className="lg:hidden sticky top-0 z-40 flex h-14 items-center justify-between border-b bg-sidebar px-4 shadow-sm [padding-top:env(safe-area-inset-top)] [min-height:calc(3.5rem+env(safe-area-inset-top))]">
        <div className="flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-secondary text-white font-display font-bold text-sm">
            H
          </div>
          <div>
            <span className="font-display text-sm font-bold text-sidebar-foreground">Hasi Aruba</span>
            <span className="text-sidebar-foreground/50 text-xs ml-1.5 hidden sm:inline">
              {t('provider.portalLabel')}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <NotificationBell recipientType="provider" push={push} />
          <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" className="text-sidebar-foreground hover:bg-sidebar-accent/60 h-8 w-8">
                {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="w-72 p-0 bg-sidebar border-sidebar-border">
              <div className="flex h-full flex-col">
                <NavContent onNavigate={() => setMobileOpen(false)} />
              </div>
            </SheetContent>
          </Sheet>
        </div>
      </div>

      {/* Desktop Sidebar */}
      <div className="hidden lg:fixed lg:inset-y-0 lg:flex lg:w-72 lg:flex-col bg-sidebar border-r border-sidebar-border shadow-sm">
        <NavContent />
      </div>

      {/* Main Content */}
      <div className="lg:pl-72">
        {/* Push onboarding banner — shown until subscribed or dismissed */}
        <PushOnboardingBanner recipientType="provider" push={push} />
        <main className="p-4 sm:p-6 lg:p-8 max-w-[1400px] [padding-bottom:max(2rem,env(safe-area-inset-bottom))]">{children}</main>
      </div>
    </div>
  );
}

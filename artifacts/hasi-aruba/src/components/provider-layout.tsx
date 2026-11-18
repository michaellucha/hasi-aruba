import { ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import { useI18n } from '@/contexts/i18n-context';
import { useAuth } from '@/contexts/auth-context';
import { Sun, Briefcase, MessageCircle, Wallet, CircleUser, LogOut, type LucideIcon } from 'lucide-react';
import { useGetProviderDashboardOverview, getGetProviderDashboardOverviewQueryOptions } from '@workspace/api-client-react';
import { PageHead } from '@/components/PageHead';
import { NotificationBell } from '@/components/notification-bell';
import { PushOnboardingBanner } from '@/components/push-onboarding-banner';
import { usePushNotifications } from '@/hooks/use-push-notifications';
import { useProviderWork } from '@/lib/provider-work';
import { WhatsappGate } from '@/components/provider/whatsapp-gate';

interface ProviderLayoutProps {
  children: ReactNode;
}

type TabId = 'today' | 'jobs' | 'chat' | 'money' | 'me';

/** Which of the five tabs an (old or new) provider page belongs to. Every existing route stays reachable. */
export function tabForPath(path: string): TabId {
  if (path.startsWith('/provider/messages')) return 'chat';
  if (['/provider/money', '/provider/earnings', '/provider/balance', '/provider/statements', '/provider/invoices', '/provider/direct/invoices'].some(p => path === p || path.startsWith(p + '/'))) return 'money';
  if (['/provider/me', '/provider/profile', '/provider/reviews', '/provider/responses'].some(p => path === p || path.startsWith(p + '/'))) return 'me';
  if (['/provider/jobs', '/provider/invites', '/provider/direct'].some(p => path === p || path.startsWith(p + '/'))) return 'jobs';
  return 'today';
}

function Badge({ n, onDark }: { n?: number; onDark?: boolean }) {
  if (!n) return null;
  return (
    <span className={[
      'flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] font-bold leading-none',
      onDark ? 'bg-hasi-warm-yellow text-hasi-navy' : 'bg-hasi-warm-yellow text-hasi-navy ring-2 ring-white',
    ].join(' ')}>
      {n > 99 ? '99+' : n}
    </span>
  );
}

export function ProviderLayout({ children }: ProviderLayoutProps) {
  const [location] = useLocation();
  const { t } = useI18n();
  const { logout } = useAuth();

  // Single shared push state — all bells and the banner stay in sync
  const push = usePushNotifications();

  // Jobs badge: the same "needs you" list the Today and Jobs pages show (Public invites, jobs
  // waiting on the provider, Direct invitations). Shared query cache, so no extra requests.
  const work = useProviderWork();
  const newJobs = work.items.filter(i => i.needsMe).length;

  // Unread chat — polled every 30 s so the badge stays fresh
  const { data: overview } = useGetProviderDashboardOverview({
    query: { ...getGetProviderDashboardOverviewQueryOptions(), refetchInterval: 30_000 },
  });
  const unreadChat = overview?.unreadChatMessages ?? 0;

  const tabs: { id: TabId; name: string; href: string; icon: LucideIcon; badge?: number }[] = [
    { id: 'today', name: t('pw.tab.today'), href: '/provider/dashboard', icon: Sun },
    { id: 'jobs', name: t('pw.tab.jobs'), href: '/provider/jobs', icon: Briefcase, badge: newJobs },
    { id: 'chat', name: t('pw.tab.chat'), href: '/provider/messages', icon: MessageCircle, badge: unreadChat },
    { id: 'money', name: t('pw.tab.money'), href: '/provider/money', icon: Wallet },
    { id: 'me', name: t('pw.tab.me'), href: '/provider/me', icon: CircleUser },
  ];
  const active = tabForPath(location);
  const signOut = () => { logout(); window.location.href = '/'; };

  return (
    <div className="min-h-screen bg-hasi-sand">
      <PageHead noIndex title="Provider Portal | Hasi Aruba" />

      {/* Phone: slim top bar */}
      <header className="lg:hidden sticky top-0 z-40 flex items-center justify-between bg-hasi-navy px-4 text-white [padding-top:env(safe-area-inset-top)] [min-height:calc(3.5rem+env(safe-area-inset-top))]">
        <Link href="/provider/dashboard" className="flex items-center gap-2.5 rounded-lg focus-visible:outline-2 focus-visible:outline-hasi-warm-yellow">
          <span className="flex h-8 w-8 items-center justify-center rounded-[10px_10px_10px_3px] bg-hasi-turquoise font-display text-base font-bold">H</span>
          <span className="font-display text-[15px] font-bold">Hasi <span className="font-medium text-white/60">Work</span></span>
        </Link>
        <div className="[&_button]:text-white [&_button:hover]:bg-white/10">
          <NotificationBell recipientType="provider" push={push} />
        </div>
      </header>

      {/* Desktop: navy rail with the same five places */}
      <aside className="hidden lg:fixed lg:inset-y-0 lg:flex lg:w-60 lg:flex-col bg-hasi-navy text-white">
        <div className="flex items-center gap-3 px-5 pt-6 pb-5">
          <Link href="/provider/dashboard" className="flex min-w-0 flex-1 items-center gap-3 rounded-lg focus-visible:outline-2 focus-visible:outline-hasi-warm-yellow">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[12px_12px_12px_4px] bg-hasi-turquoise font-display text-lg font-bold">H</span>
            <span className="min-w-0">
              <span className="block font-display text-base font-bold leading-tight">Hasi Aruba</span>
              <span className="block text-[11px] font-medium uppercase tracking-wide text-white/50">{t('provider.portalLabel')}</span>
            </span>
          </Link>
          <div className="[&_button]:text-white [&_button:hover]:bg-white/10"><NotificationBell recipientType="provider" push={push} /></div>
        </div>
        <nav aria-label={t('pw.nav.label')} className="flex-1 space-y-1 px-3 py-2">
          {tabs.map(tab => {
            const on = tab.id === active;
            const Icon = tab.icon;
            return (
              <Link
                key={tab.id}
                href={tab.href}
                aria-current={on ? 'page' : undefined}
                className={[
                  'flex min-h-12 items-center gap-3 rounded-[14px] px-3.5 text-[15px] font-semibold transition-[background-color,border-color,color] duration-150',
                  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-hasi-warm-yellow',
                  on ? 'bg-white text-hasi-navy' : 'text-white/75 hover:bg-white/10 hover:text-white',
                ].join(' ')}
              >
                <Icon className={`h-5 w-5 shrink-0 ${on ? 'text-hasi-turquoise' : ''}`} aria-hidden="true" />
                <span className="flex-1">{tab.name}</span>
                <Badge n={tab.badge} onDark />
              </Link>
            );
          })}
        </nav>
        {/* Wave foot, echoing the Today band */}
        <svg aria-hidden="true" className="h-10 w-full text-hasi-deep-blue/60" viewBox="0 0 240 40" preserveAspectRatio="none">
          <path d="M0 40 L0 22 C40 6 90 4 130 18 C170 32 210 30 240 14 L240 40 Z" fill="currentColor" />
        </svg>
        <div className="bg-hasi-deep-blue/60 px-3 pb-5">
          <button onClick={signOut} className="flex min-h-11 w-full items-center gap-3 rounded-[14px] px-3.5 text-sm font-medium text-white/70 transition-[background-color,border-color,color] hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-hasi-warm-yellow">
            <LogOut className="h-4 w-4" aria-hidden="true" />{t('pw.logout')}
          </button>
        </div>
      </aside>

      <div className="lg:pl-60">
        <PushOnboardingBanner recipientType="provider" push={push} />
        <main className="mx-auto max-w-6xl px-4 pt-4 sm:px-6 sm:pt-6 lg:px-10 lg:pt-8 pb-[calc(6rem+env(safe-area-inset-bottom))] lg:pb-12">
          <WhatsappGate path={location}>{children}</WhatsappGate>
        </main>
      </div>

      {/* Phone: bottom tab bar */}
      <nav
        aria-label={t('pw.nav.label')}
        className="lg:hidden fixed inset-x-0 bottom-0 z-40 border-t border-hasi-line bg-white/95 backdrop-blur [padding-bottom:env(safe-area-inset-bottom)]"
      >
        <ul className="mx-auto flex max-w-lg">
          {tabs.map(tab => {
            const on = tab.id === active;
            const Icon = tab.icon;
            return (
              <li key={tab.id} className="flex-1">
                <Link
                  href={tab.href}
                  aria-current={on ? 'page' : undefined}
                  className={[
                    'relative flex h-16 flex-col items-center justify-center gap-1 text-[12px] font-semibold transition-[background-color,border-color,color] duration-150',
                    'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-hasi-turquoise',
                    on ? 'text-hasi-navy' : 'text-muted-foreground',
                  ].join(' ')}
                >
                  <span className={`relative flex h-8 w-12 items-center justify-center rounded-full transition-[background-color,border-color,color] duration-150 ${on ? 'bg-hasi-light-aqua text-hasi-aqua-ink' : ''}`}>
                    <Icon className="h-[22px] w-[22px]" aria-hidden="true" strokeWidth={on ? 2.4 : 2} />
                    {!!tab.badge && <span className="absolute -right-0.5 -top-1"><Badge n={tab.badge} /></span>}
                  </span>
                  {tab.name}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}

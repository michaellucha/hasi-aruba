/**
 * OrgLayout — shell for the Property Operations portal.
 *
 * Mobile: fixed bottom nav (Home, Requests, Messages, + New, Account).
 * Desktop: top header + content area (no sidebar needed at this scale).
 */
import { ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import { PageHead } from '@/components/PageHead';
import { useOrgAuth } from '@/contexts/org-auth-context';
import {
  Home,
  ClipboardList,
  MessageSquare,
  Plus,
  User,
  Bell,
  Receipt,
} from 'lucide-react';

interface OrgLayoutProps {
  children: ReactNode;
  title?: string;
  /** org name shown in header, falls back to "Property Operations" */
  orgName?: string;
}

interface NavItem {
  label: string;
  icon: React.ComponentType<{ className?: string; style?: React.CSSProperties }>;
  href: string;
  accent?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { label: 'Home', icon: Home, href: '/org' },
  { label: 'Requests', icon: ClipboardList, href: '/org/requests' },
  { label: 'New', icon: Plus, href: '/org/requests/new', accent: true },
  { label: 'Invoices', icon: Receipt, href: '/org/invoices' },
  { label: 'Messages', icon: MessageSquare, href: '/org/messages' },
  { label: 'Account', icon: User, href: '/org/account' },
];

export function OrgLayout({ children, title, orgName }: OrgLayoutProps) {
  const [location] = useLocation();
  const { isAuthenticated } = useOrgAuth();

  const isActive = (href: string) => {
    if (href === '/org') return location === '/org' || location === '/org/';
    return location.startsWith(href);
  };

  return (
    <div className="min-h-screen flex flex-col bg-background">
      {title && <PageHead noIndex title={`${title} | Property Operations | Hasi Aruba`} />}

      {/* Top header */}
      <header className="sticky top-0 z-40 bg-white border-b shadow-sm">
        <div className="flex items-center justify-between px-4 h-14 max-w-4xl mx-auto">
          <div className="flex items-center gap-2.5">
            {/* HASI wordmark */}
            <Link href="/org">
              <span className="font-display font-bold text-lg tracking-tight" style={{ color: '#062B4F' }}>
                HASI
              </span>
            </Link>
            <span className="hidden sm:inline text-muted-foreground text-xs font-medium border-l pl-2.5">
              {orgName ?? 'Property Operations'}
            </span>
          </div>
          <div className="flex items-center gap-1">
            <Link href="/org/notifications">
              <button className="p-2 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted transition-colors">
                <Bell className="h-4.5 w-4.5" />
              </button>
            </Link>
          </div>
        </div>
      </header>

      {/* Main content — add bottom padding on mobile to clear the nav bar */}
      <main className="flex-1 pb-20 sm:pb-0">
        {children}
      </main>

      {/* Mobile bottom nav */}
      {isAuthenticated && (
        <nav className="fixed bottom-0 inset-x-0 z-50 sm:hidden bg-white border-t">
          <div className="flex items-center justify-around px-2 py-1 safe-area-inset-bottom">
            {NAV_ITEMS.map(item => {
              const active = isActive(item.href);
              const Icon = item.icon;
              if (item.accent) {
                return (
                  <Link key={item.href} href={item.href}>
                    <button className="flex flex-col items-center gap-0.5 min-w-[52px] py-1">
                      <span
                        className="h-10 w-10 rounded-full flex items-center justify-center shadow-sm"
                        style={{ background: '#10A6A6' }}
                      >
                        <Icon className="h-5 w-5 text-white" />
                      </span>
                    </button>
                  </Link>
                );
              }
              return (
                <Link key={item.href} href={item.href}>
                  <button className="flex flex-col items-center gap-0.5 min-w-[52px] py-1">
                    <Icon
                      className="h-5 w-5"
                      style={{ color: active ? '#10A6A6' : '#9ca3af' }}
                    />
                    <span
                      className="text-[10px] font-medium"
                      style={{ color: active ? '#10A6A6' : '#9ca3af' }}
                    >
                      {item.label}
                    </span>
                  </button>
                </Link>
              );
            })}
          </div>
        </nav>
      )}
    </div>
  );
}

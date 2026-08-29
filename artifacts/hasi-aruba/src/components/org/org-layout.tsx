/**
 * OrgLayout — Property Operations Control Center Shell.
 *
 * Desktop: Full-featured top navigation header with active indicator,
 *          always-visible "+ New Request" CTA, notification badge, and account menu.
 * Mobile: Sticky top bar + fixed bottom nav for rapid field navigation.
 */
import { ReactNode, useState, useEffect } from 'react';
import { Link, useLocation } from 'wouter';
import { PageHead } from '@/components/PageHead';
import { useOrgAuth } from '@/contexts/org-auth-context';
import { Button } from '@/components/ui/button';
import {
  LayoutDashboard,
  ClipboardList,
  Building2,
  Receipt,
  Star,
  MessageSquare,
  Plus,
  Bell,
  Settings,
  User,
} from 'lucide-react';

const API = import.meta.env.BASE_URL.replace(/\/$/, '');

interface OrgLayoutProps {
  children: ReactNode;
  title?: string;
  /** org name shown in header, falls back to "Property Operations" */
  orgName?: string;
  maxWidth?: string;
}

interface NavItem {
  label: string;
  icon: React.ComponentType<{ className?: string; style?: React.CSSProperties }>;
  href: string;
  matchPrefix?: boolean;
}

const DESKTOP_NAV_ITEMS: NavItem[] = [
  { label: 'Dashboard', icon: LayoutDashboard, href: '/org' },
  { label: 'Requests', icon: ClipboardList, href: '/org/requests', matchPrefix: true },
  { label: 'Properties', icon: Building2, href: '/org/properties', matchPrefix: true },
  { label: 'Invoices', icon: Receipt, href: '/org/invoices', matchPrefix: true },
  { label: 'Reviews', icon: Star, href: '/org/reviews', matchPrefix: true },
  { label: 'Messages', icon: MessageSquare, href: '/org/messages', matchPrefix: true },
];

const MOBILE_NAV_ITEMS = [
  { label: 'Dashboard', icon: LayoutDashboard, href: '/org' },
  { label: 'Requests', icon: ClipboardList, href: '/org/requests' },
  { label: 'Create', icon: Plus, href: '/org/requests/new', accent: true },
  { label: 'Properties', icon: Building2, href: '/org/properties' },
  { label: 'Account', icon: Settings, href: '/org/account' },
];

export function OrgLayout({ children, title, orgName, maxWidth }: OrgLayoutProps) {
  const [location] = useLocation();
  const { isAuthenticated, token } = useOrgAuth();
  const [unreadCount, setUnreadCount] = useState(0);

  const isActive = (href: string, matchPrefix = false) => {
    if (href === '/org') return location === '/org' || location === '/org/';
    return matchPrefix ? location.startsWith(href) : location === href;
  };

  useEffect(() => {
    if (!token) return;
    let isCancelled = false;
    fetch(`${API}/api/org/notifications`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((res) => (res.ok ? res.json() : []))
      .then((data: unknown) => {
        if (isCancelled || !Array.isArray(data)) return;
        const unread = data.filter((n: { isRead?: boolean }) => !n.isRead).length;
        setUnreadCount(unread);
      })
      .catch(() => {});

    return () => {
      isCancelled = true;
    };
  }, [token, location]);

  return (
    <div className="min-h-screen flex flex-col bg-[#FAF9F6]">
      {title && <PageHead noIndex title={`${title} | Property Operations | Hasi Aruba`} />}

      {/* Top Header */}
      <header className="sticky top-0 z-40 bg-white border-b border-border/80 shadow-xs backdrop-blur-md bg-white/95">
        <div className="flex items-center justify-between px-4 sm:px-6 lg:px-8 h-16 max-w-7xl mx-auto w-full">
          {/* Brand + Org Name */}
          <div className="flex items-center gap-3">
            <Link href="/org" className="flex items-center gap-2 group">
              <span
                className="font-display font-black text-xl tracking-tight transition-transform group-hover:scale-105"
                style={{ color: '#062B4F' }}
              >
                HASI
              </span>
              <span className="text-[11px] font-bold tracking-wider uppercase px-1.5 py-0.5 rounded bg-primary/10 text-primary hidden xs:inline">
                Direct Ops
              </span>
            </Link>

            <div className="hidden sm:flex items-center gap-2 pl-3 border-l border-slate-200">
              <Building2 className="h-3.5 w-3.5 text-muted-foreground" />
              <span className="text-xs font-semibold text-slate-700 max-w-[200px] lg:max-w-[280px] truncate">
                {orgName ?? 'Property Operations'}
              </span>
            </div>
          </div>

          {/* Desktop Navigation Links */}
          <nav className="hidden md:flex items-center gap-1">
            {DESKTOP_NAV_ITEMS.map((item) => {
              const active = isActive(item.href, item.matchPrefix);
              const Icon = item.icon;
              return (
                <Link key={item.href} href={item.href}>
                  <button
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                      active
                        ? 'bg-primary/10 text-primary shadow-2xs font-bold'
                        : 'text-muted-foreground hover:text-foreground hover:bg-slate-100'
                    }`}
                  >
                    <Icon className={`h-4 w-4 ${active ? 'text-primary' : 'text-muted-foreground'}`} />
                    <span>{item.label}</span>
                  </button>
                </Link>
              );
            })}
          </nav>

          {/* Right Action Utilities */}
          <div className="flex items-center gap-2 sm:gap-2.5">
            {/* Always visible primary + New Request button */}
            <Link href="/org/requests/new">
              <Button
                size="sm"
                className="gap-1.5 font-semibold text-xs sm:text-sm h-9 px-3 sm:px-3.5 shadow-sm text-white transition-transform active:scale-95"
                style={{ background: '#10A6A6' }}
              >
                <Plus className="h-4 w-4" />
                <span className="hidden xs:inline">New Request</span>
                <span className="xs:hidden">Request</span>
              </Button>
            </Link>

            {/* Notification Bell */}
            <Link href="/org/notifications">
              <button
                className="relative p-2 rounded-lg text-slate-600 hover:text-foreground hover:bg-slate-100 transition-colors"
                aria-label="Notifications"
              >
                <Bell className="h-4.5 w-4.5" />
                {unreadCount > 0 && (
                  <span className="absolute top-1.5 right-1.5 h-2.5 w-2.5 rounded-full bg-red-500 ring-2 ring-white animate-pulse" />
                )}
              </button>
            </Link>

            {/* User / Settings Link */}
            <Link href="/org/account">
              <button
                className="hidden sm:flex p-2 rounded-lg text-slate-600 hover:text-foreground hover:bg-slate-100 transition-colors"
                aria-label="Organization Settings"
              >
                <Settings className="h-4.5 w-4.5" />
              </button>
            </Link>
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 pb-24 sm:pb-12">
        <div className={`w-full mx-auto ${maxWidth ?? 'max-w-7xl px-4 sm:px-6 lg:px-8 py-6 sm:py-8'}`}>
          {children}
        </div>
      </main>

      {/* Mobile Bottom Navigation */}
      {isAuthenticated && (
        <nav className="fixed bottom-0 inset-x-0 z-50 md:hidden bg-white/95 backdrop-blur-md border-t border-slate-200/90 shadow-lg">
          <div className="flex items-center justify-around px-2 py-1.5 safe-area-inset-bottom">
            {MOBILE_NAV_ITEMS.map((item) => {
              const active = isActive(item.href, item.href !== '/org');
              const Icon = item.icon;
              if (item.accent) {
                return (
                  <Link key={item.href} href={item.href}>
                    <button className="flex flex-col items-center justify-center -mt-4 min-w-[56px] py-0.5">
                      <span
                        className="h-11 w-11 rounded-full flex items-center justify-center shadow-md text-white transition-transform active:scale-95"
                        style={{ background: '#10A6A6' }}
                      >
                        <Icon className="h-5 w-5 stroke-[2.5]" />
                      </span>
                      <span className="text-[10px] font-bold text-primary mt-0.5">
                        {item.label}
                      </span>
                    </button>
                  </Link>
                );
              }
              return (
                <Link key={item.href} href={item.href}>
                  <button className="flex flex-col items-center gap-0.5 min-w-[50px] py-1">
                    <Icon
                      className="h-5 w-5"
                      style={{ color: active ? '#10A6A6' : '#64748b' }}
                    />
                    <span
                      className={`text-[10px] ${active ? 'font-bold text-[#10A6A6]' : 'font-medium text-slate-500'}`}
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


import { ReactNode } from 'react';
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
} from 'lucide-react';
import { Sheet, SheetContent, SheetTrigger } from '@/components/ui/sheet';

interface ProviderLayoutProps {
  children: ReactNode;
}

export function ProviderLayout({ children }: ProviderLayoutProps) {
  const [location] = useLocation();
  const { t } = useI18n();
  const { logout } = useAuth();

  const navigation = [
    { name: t('provider.dashboard'), href: '/provider/dashboard', icon: LayoutDashboard },
    { name: t('provider.invites'), href: '/provider/invites', icon: Mail },
    { name: t('provider.responses'), href: '/provider/responses', icon: FileText },
    { name: t('provider.jobs'), href: '/provider/jobs', icon: Briefcase },
    { name: t('provider.invoices'), href: '/provider/invoices', icon: FileSpreadsheet },
    { name: t('provider.balance'), href: '/provider/balance', icon: DollarSign },
    { name: t('provider.statements'), href: '/provider/statements', icon: Receipt },
    { name: t('provider.reviews'), href: '/provider/reviews', icon: Star },
    { name: t('provider.profile'), href: '/provider/profile', icon: User },
  ];

  const NavContent = () => (
    <>
      <div className="p-6 border-b">
        <Link href="/" className="flex items-center gap-2">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-secondary">
            <span className="font-display text-lg font-bold text-secondary-foreground">H</span>
          </div>
          <div>
            <div className="font-display text-lg font-bold">Hasi Aruba</div>
            <div className="text-xs text-muted-foreground">Provider Portal</div>
          </div>
        </Link>
      </div>

      <nav className="flex-1 p-4 space-y-1">
        {navigation.map((item) => {
          const Icon = item.icon;
          const isActive = location === item.href;
          return (
            <Link key={item.href} href={item.href}>
              <button
                className={`w-full flex items-center gap-3 px-4 py-3 rounded-lg text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-secondary text-secondary-foreground'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                }`}
              >
                <Icon className="h-5 w-5" />
                {item.name}
              </button>
            </Link>
          );
        })}
      </nav>

      <div className="p-4 border-t">
        <Button
          variant="ghost"
          className="w-full justify-start gap-3"
          onClick={() => {
            logout();
            window.location.href = '/';
          }}
        >
          <LogOut className="h-5 w-5" />
          Logout
        </Button>
      </div>
    </>
  );

  return (
    <div className="min-h-screen bg-background">
      {/* Mobile Header */}
      <div className="lg:hidden sticky top-0 z-40 flex h-16 items-center gap-4 border-b bg-card px-4">
        <Sheet>
          <SheetTrigger asChild>
            <Button variant="ghost" size="icon">
              <Menu className="h-6 w-6" />
            </Button>
          </SheetTrigger>
          <SheetContent side="left" className="w-72 p-0">
            <div className="flex h-full flex-col">
              <NavContent />
            </div>
          </SheetContent>
        </Sheet>
        <div className="font-display text-lg font-bold">Hasi Aruba</div>
      </div>

      {/* Desktop Sidebar */}
      <div className="hidden lg:fixed lg:inset-y-0 lg:flex lg:w-72 lg:flex-col border-r bg-card">
        <NavContent />
      </div>

      {/* Main Content */}
      <div className="lg:pl-72">
        <main className="p-4 sm:p-6 lg:p-8">{children}</main>
      </div>
    </div>
  );
}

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
} from 'lucide-react';
import { Sheet, SheetContent, SheetTrigger } from '@/components/ui/sheet';

interface AdminLayoutProps {
  children: ReactNode;
}

export function AdminLayout({ children }: AdminLayoutProps) {
  const [location] = useLocation();
  const { t } = useI18n();
  const { logout } = useAuth();

  const navigation = [
    { name: t('admin.dashboard'), href: '/admin', icon: LayoutDashboard },
    { name: t('admin.requests'), href: '/admin/requests', icon: FileText },
    { name: t('admin.providers'), href: '/admin/providers', icon: Users },
    { name: t('admin.jobs'), href: '/admin/jobs', icon: Briefcase },
    { name: t('admin.reviews'), href: '/admin/reviews', icon: Star },
    { name: t('admin.statements'), href: '/admin/statements', icon: Receipt },
    { name: t('admin.whatsapp'), href: '/admin/whatsapp-queue', icon: MessageSquare },
    { name: t('admin.audit'), href: '/admin/audit-logs', icon: FileSearch },
    { name: t('admin.settings'), href: '/admin/settings', icon: Settings },
    { name: t('admin.pricing'), href: '/admin/pricing', icon: DollarSign },
    { name: t('admin.categories'), href: '/admin/categories', icon: FolderOpen },
    { name: t('admin.areas'), href: '/admin/areas', icon: MapPin },
    { name: t('admin.emails'), href: '/admin/email-outbox', icon: Mail },
  ];

  const NavContent = () => (
    <>
      <div className="p-6 border-b">
        <Link href="/" className="flex items-center gap-2">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary">
            <span className="font-display text-lg font-bold text-primary-foreground">H</span>
          </div>
          <div>
            <div className="font-display text-lg font-bold">Hasi Aruba</div>
            <div className="text-xs text-muted-foreground">Admin Portal</div>
          </div>
        </Link>
      </div>

      <nav className="flex-1 p-4 space-y-1 overflow-y-auto">
        {navigation.map((item) => {
          const Icon = item.icon;
          const isActive = location === item.href;
          return (
            <Link key={item.href} href={item.href}>
              <button
                className={`w-full flex items-center gap-3 px-4 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                }`}
              >
                <Icon className="h-4 w-4 flex-shrink-0" />
                <span className="truncate">{item.name}</span>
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
        <div className="font-display text-lg font-bold">Hasi Admin</div>
      </div>

      <div className="hidden lg:fixed lg:inset-y-0 lg:flex lg:w-72 lg:flex-col border-r bg-card">
        <NavContent />
      </div>

      <div className="lg:pl-72">
        <main className="p-4 sm:p-6 lg:p-8">{children}</main>
      </div>
    </div>
  );
}

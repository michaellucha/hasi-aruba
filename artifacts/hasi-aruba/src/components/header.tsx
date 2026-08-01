import { Link, useLocation } from 'wouter';
import { useI18n } from '@/contexts/i18n-context';
import { useAuth } from '@/contexts/auth-context';
import { Button } from '@/components/ui/button';
import { Globe } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

export function Header() {
  const { lang, setLang, t } = useI18n();
  const { isAuthenticated, role, logout } = useAuth();
  const [location] = useLocation();

  const isActive = (path: string) => location === path;

  return (
    <header className="sticky top-0 z-50 w-full border-b bg-card/95 backdrop-blur supports-[backdrop-filter]:bg-card/80">
      <div className="container mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex h-16 items-center justify-between">
          <div className="flex items-center gap-8">
            <Link href="/" className="flex items-center gap-2">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary">
                <span className="font-display text-lg font-bold text-primary-foreground">H</span>
              </div>
              <span className="font-display text-xl font-bold text-foreground">Hasi Aruba</span>
            </Link>

            <nav className="hidden md:flex items-center gap-1">
              <Link
                href="/services"
                className={`px-3 py-2 text-sm font-medium rounded-md transition-colors ${
                  isActive('/services')
                    ? 'text-foreground bg-muted'
                    : 'text-muted-foreground hover:text-foreground hover:bg-muted/50'
                }`}
              >
                {t('nav.services')}
              </Link>
              <Link
                href="/providers"
                className={`px-3 py-2 text-sm font-medium rounded-md transition-colors ${
                  isActive('/providers')
                    ? 'text-foreground bg-muted'
                    : 'text-muted-foreground hover:text-foreground hover:bg-muted/50'
                }`}
              >
                {t('nav.providers')}
              </Link>
              <Link
                href="/how-it-works"
                className={`px-3 py-2 text-sm font-medium rounded-md transition-colors ${
                  isActive('/how-it-works')
                    ? 'text-foreground bg-muted'
                    : 'text-muted-foreground hover:text-foreground hover:bg-muted/50'
                }`}
              >
                {t('nav.howItWorks')}
              </Link>
              <Link
                href="/about"
                className={`px-3 py-2 text-sm font-medium rounded-md transition-colors ${
                  isActive('/about')
                    ? 'text-foreground bg-muted'
                    : 'text-muted-foreground hover:text-foreground hover:bg-muted/50'
                }`}
              >
                {t('nav.about')}
              </Link>
              {!isAuthenticated && (
                <Link
                  href="/my-requests"
                  className={`px-3 py-2 text-sm font-medium rounded-md transition-colors ${
                    isActive('/my-requests')
                      ? 'text-foreground bg-muted'
                      : 'text-muted-foreground hover:text-foreground hover:bg-muted/50'
                  }`}
                >
                  {t('myRequests.trackLink').replace(' →', '')}
                </Link>
              )}
            </nav>
          </div>

          <div className="flex items-center gap-3">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="sm" className="gap-2">
                  <Globe className="h-4 w-4" />
                  <span className="hidden sm:inline">{lang.toUpperCase()}</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onClick={() => setLang('en')}>English</DropdownMenuItem>
                <DropdownMenuItem onClick={() => setLang('es')}>Español</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            {isAuthenticated ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="sm">
                    {role === 'provider' ? 'Provider' : role === 'admin' ? 'Admin' : 'Account'}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {role === 'provider' && (
                    <DropdownMenuItem asChild>
                      <Link href="/provider/dashboard">Dashboard</Link>
                    </DropdownMenuItem>
                  )}
                  {role === 'admin' && (
                    <DropdownMenuItem asChild>
                      <Link href="/admin">Dashboard</Link>
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem onClick={logout}>Logout</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <>
                <Link href="/request">
                  <Button variant="default" size="sm" className="hidden sm:flex">
                    {t('cta.requestService')}
                  </Button>
                </Link>
                <Link href="/apply">
                  <Button variant="outline" size="sm" className="hidden md:flex">
                    {t('nav.apply')}
                  </Button>
                </Link>
              </>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}

import { useState } from 'react';
import { Link, useLocation } from 'wouter';
import { useI18n } from '@/contexts/i18n-context';
import { useAuth } from '@/contexts/auth-context';
import { Button } from '@/components/ui/button';
import { Globe, Menu, X, ChevronRight, Download } from 'lucide-react';
import { useInstallPrompt } from '@/hooks/use-install-prompt';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Sheet, SheetContent, SheetTrigger, SheetTitle } from '@/components/ui/sheet';
import { Logo } from '@/components/hasi/Logo';

export function Header() {
  const { lang, setLang, t } = useI18n();
  const { isAuthenticated, role, logout } = useAuth();
  const [location] = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const { canShow, isIos, triggerInstall } = useInstallPrompt('hasi-install-dismissed-header');

  const isActive = (path: string) => location === path;

  const navLinks = [
    { href: '/services', label: t('nav.services') },
    { href: '/providers', label: t('nav.providers') },
    { href: '/how-it-works', label: t('nav.howItWorks') },
    { href: '/about', label: t('nav.about') },
    { href: '/my-requests', label: t('nav.trackRequest') },
  ];

  return (
    <header className="sticky top-0 z-50 w-full border-b bg-white/95 backdrop-blur supports-[backdrop-filter]:bg-white/90 shadow-sm [padding-top:env(safe-area-inset-top)]">
      <div className="container mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex h-16 items-center justify-between">
          {/* Logo */}
          <Logo variant="full" size="md" />

          {/* Desktop Nav */}
          <nav className="hidden lg:flex items-center gap-1">
            {navLinks.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className={`px-3 py-2 text-sm font-medium rounded-md transition-colors ${
                  isActive(link.href)
                    ? 'text-[#062B4F] bg-[#EAF9F7]'
                    : 'text-[#50677E] hover:text-[#062B4F] hover:bg-[#EAF9F7]'
                }`}
              >
                {link.label}
              </Link>
            ))}
          </nav>

          {/* Desktop Right */}
          <div className="hidden lg:flex items-center gap-2">
            {/* Install prompt — Android one-tap or iOS indicator */}
            {canShow && (
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5 border-[#10A6A6]/40 text-hasi-aqua-ink hover:bg-[#EAF9F7] hover:border-[#10A6A6]"
                onClick={isIos ? undefined : triggerInstall}
                title={isIos ? t('install.ios.step1') : undefined}
              >
                <Download className="h-3.5 w-3.5" />
                {t('install.action')}
              </Button>
            )}

            {/* Language switcher */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={t('nav.language') + ' ' + lang.toUpperCase()}
                  className="min-h-11 min-w-11 gap-1.5 text-[#50677E] hover:text-[#062B4F]"
                >
                  <Globe className="h-4 w-4" />
                  <span className="text-xs font-semibold">{lang.toUpperCase()}</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="[&_[role=menuitem]]:min-h-11">
                <DropdownMenuItem onClick={() => setLang('en')}>English</DropdownMenuItem>
                <DropdownMenuItem onClick={() => setLang('es')}>Español</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            {isAuthenticated ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="sm" className="border-[#062B4F]/20 text-[#062B4F]">
                    {role === 'provider' ? t('provider.dashboard') : role === 'admin' ? 'Admin' : 'Account'}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="[&_[role=menuitem]]:min-h-11">
                  {role === 'provider' && (
                    <DropdownMenuItem asChild>
                      <Link href="/provider/dashboard">{t('provider.dashboard')}</Link>
                    </DropdownMenuItem>
                  )}
                  {role === 'admin' && (
                    <DropdownMenuItem asChild>
                      <Link href="/admin">{t('admin.dashboard')}</Link>
                    </DropdownMenuItem>
                  )}
                  {role === 'customer' && (
                    <DropdownMenuItem asChild>
                      <Link href="/account">My Account</Link>
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem onClick={logout}>{t('nav.logout')}</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <>
                <Button asChild variant="ghost" size="sm" className="text-[#50677E] hover:text-[#062B4F]">
                  <Link href="/provider/login">{t('nav.providerLogin')}</Link>
                </Button>
                <Button
                  asChild
                  size="sm"
                  className="bg-hasi-navy hover:bg-hasi-deep-blue text-white font-semibold px-5 shadow-sm"
                >
                  <Link href="/request">{t('cta.requestService')}</Link>
                </Button>
              </>
            )}
          </div>

          {/* Mobile right — CTA + hamburger */}
          <div className="flex lg:hidden items-center gap-2">
            <Button
              asChild
              size="sm"
              className="bg-hasi-navy hover:bg-hasi-deep-blue text-white font-semibold shadow-sm text-xs px-3"
            >
              <Link href="/request">{t('cta.requestService')}</Link>
            </Button>
            <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
              <SheetTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={lang === 'es' ? 'Menú' : 'Menu'}
                  className="h-11 w-11 text-[#062B4F]"
                >
                  {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
                </Button>
              </SheetTrigger>
              <SheetContent
                side="right"
                aria-describedby={undefined}
                className="w-80 p-0 bg-white [&>button]:min-h-11 [&>button]:min-w-11 [&>button]:grid [&>button]:place-items-center [&_a]:min-h-11"
              >
                <SheetTitle className="sr-only">{lang === 'es' ? 'Menú' : 'Menu'}</SheetTitle>
                <div className="flex flex-col h-full">
                  {/* Sheet header */}
                  <div className="flex items-center justify-between px-5 py-4 border-b">
                    <Logo variant="full" size="sm" />
                  </div>

                  {/* Nav links */}
                  <nav className="flex-1 flex flex-col py-4 px-3 gap-1 overflow-y-auto">
                    {navLinks.map((link) => (
                      <Link
                        key={link.href}
                        href={link.href}
                        onClick={() => setMobileOpen(false)}
                        className={`flex items-center justify-between px-4 py-3 rounded-lg text-sm font-medium transition-colors ${
                          isActive(link.href)
                            ? 'bg-[#EAF9F7] text-[#062B4F]'
                            : 'text-[#50677E] hover:bg-[#EAF9F7] hover:text-[#062B4F]'
                        }`}
                      >
                        {link.label}
                        <ChevronRight className="h-4 w-4 opacity-40" />
                      </Link>
                    ))}

                    <div className="h-px bg-border mx-1 my-2" />

                    {/* Language switcher */}
                    <div className="flex items-center gap-2 px-4 py-2">
                      <Globe className="h-4 w-4 text-[#50677E]" />
                      <span className="text-sm text-[#50677E] mr-2">{t('nav.language')}:</span>
                      <button
                        onClick={() => setLang('en')}
                        className={`min-h-11 min-w-11 text-sm font-medium px-2 py-1 rounded ${lang === 'en' ? 'bg-[#EAF9F7] text-[#062B4F]' : 'text-[#50677E]'}`}
                      >
                        EN
                      </button>
                      <button
                        onClick={() => setLang('es')}
                        className={`min-h-11 min-w-11 text-sm font-medium px-2 py-1 rounded ${lang === 'es' ? 'bg-[#EAF9F7] text-[#062B4F]' : 'text-[#50677E]'}`}
                      >
                        ES
                      </button>
                    </div>

                    <div className="h-px bg-border mx-1 my-2" />

                    {isAuthenticated ? (
                      <>
                        {role === 'provider' && (
                          <Link
                            href="/provider/dashboard"
                            onClick={() => setMobileOpen(false)}
                            className="flex items-center justify-between px-4 py-3 rounded-lg text-sm font-medium text-[#50677E] hover:bg-[#EAF9F7] hover:text-[#062B4F] transition-colors"
                          >
                            {t('provider.dashboard')}
                            <ChevronRight className="h-4 w-4 opacity-40" />
                          </Link>
                        )}
                        {role === 'customer' && (
                          <Link
                            href="/account"
                            onClick={() => setMobileOpen(false)}
                            className="flex items-center justify-between px-4 py-3 rounded-lg text-sm font-medium text-[#50677E] hover:bg-[#EAF9F7] hover:text-[#062B4F] transition-colors"
                          >
                            My Account
                            <ChevronRight className="h-4 w-4 opacity-40" />
                          </Link>
                        )}
                        <button
                          onClick={() => {
                            logout();
                            setMobileOpen(false);
                          }}
                          className="flex items-center px-4 py-3 rounded-lg text-sm font-medium text-[#50677E] hover:bg-muted transition-colors"
                        >
                          {t('nav.logout')}
                        </button>
                      </>
                    ) : (
                      <Link
                        href="/provider/login"
                        onClick={() => setMobileOpen(false)}
                        className="flex items-center justify-between px-4 py-3 rounded-lg text-sm font-medium text-[#50677E] hover:bg-[#EAF9F7] hover:text-[#062B4F] transition-colors"
                      >
                        {t('nav.providerLogin')}
                        <ChevronRight className="h-4 w-4 opacity-40" />
                      </Link>
                    )}
                  </nav>

                  {/* Bottom CTA */}
                  <div className="px-5 pb-6 pt-3 border-t">
                    <Button
                      asChild
                      className="w-full bg-hasi-navy hover:bg-hasi-deep-blue text-white font-semibold h-12 text-base shadow-sm"
                    >
                      <Link href="/request" onClick={() => setMobileOpen(false)}>
                        {t('cta.requestService')}
                      </Link>
                    </Button>
                    <Button
                      asChild
                      variant="outline"
                      className="w-full mt-2 h-11 border-[#062B4F]/20 text-[#062B4F]"
                    >
                      <Link href="/apply" onClick={() => setMobileOpen(false)}>
                        {t('nav.apply')}
                      </Link>
                    </Button>
                    {canShow && (
                      <Button
                        variant="outline"
                        className="w-full mt-2 h-11 gap-2 border-[#10A6A6]/40 text-hasi-aqua-ink hover:bg-[#EAF9F7] hover:border-[#10A6A6]"
                        onClick={() => {
                          if (!isIos) triggerInstall();
                          setMobileOpen(false);
                        }}
                      >
                        <Download className="h-4 w-4" />
                        {t('install.action')}
                      </Button>
                    )}
                  </div>
                </div>
              </SheetContent>
            </Sheet>
          </div>
        </div>
      </div>
    </header>
  );
}

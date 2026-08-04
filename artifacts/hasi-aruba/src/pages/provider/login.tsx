import { useState, useEffect } from 'react';
import { useLocation, Link } from 'wouter';
import { useAuth } from '@/contexts/auth-context';
import { useI18n } from '@/contexts/i18n-context';
import { PageHead } from '@/components/PageHead';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import { useQuery } from '@tanstack/react-query';

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-5 w-5" aria-hidden="true">
      <path
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
        fill="#4285F4"
      />
      <path
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
        fill="#34A853"
      />
      <path
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z"
        fill="#FBBC05"
      />
      <path
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
        fill="#EA4335"
      />
    </svg>
  );
}

function errorMessage(code: string): string {
  switch (code) {
    case 'email_exists':
      return 'An account with this email already exists. Please log in using your existing method, then connect Google from Profile Settings.';
    case 'google_cancelled':
      return 'Google sign-in was cancelled.';
    case 'google_failed':
      return 'Google sign-in failed. Please try again.';
    case 'invalid_state':
      return 'Session expired. Please try again.';
    default:
      return 'Something went wrong. Please try again.';
  }
}

/** Decorative wave/circle motif for the brand panel */
function BrandDecoration() {
  return (
    <svg
      viewBox="0 0 400 320"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className="w-full max-w-sm opacity-20"
      aria-hidden="true"
    >
      <circle cx="200" cy="160" r="140" stroke="white" strokeWidth="1.5" />
      <circle cx="200" cy="160" r="100" stroke="white" strokeWidth="1.5" />
      <circle cx="200" cy="160" r="60" stroke="white" strokeWidth="1.5" />
      <path
        d="M20 200 Q100 120 200 160 Q300 200 380 120"
        stroke="white"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path
        d="M20 240 Q100 160 200 200 Q300 240 380 160"
        stroke="white"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path
        d="M20 280 Q100 200 200 240 Q300 280 380 200"
        stroke="white"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

export default function ProviderLoginPage() {
  const [, setLocation] = useLocation();
  const { login } = useAuth();
  const { t, lang } = useI18n();
  const redirectAfterLogin =
    new URLSearchParams(window.location.search).get('redirect') ?? '/provider/dashboard';
  const errorCode = new URLSearchParams(window.location.search).get('error');
  const { toast } = useToast();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    if (errorCode) {
      toast({
        title: 'Sign-in error',
        description: errorMessage(errorCode),
        variant: 'destructive',
      });
    }
  }, [errorCode]); // eslint-disable-line react-hooks/exhaustive-deps

  const { data: authConfig } = useQuery({
    queryKey: ['auth-config'],
    queryFn: () => fetch('/api/auth/config').then((r) => r.json()) as Promise<{ googleEnabled: boolean }>,
    staleTime: Infinity,
  });

  const googleEnabled = authConfig?.googleEnabled ?? false;

  const handleGoogleLogin = () => {
    window.location.href = '/api/auth/google?intent=login';
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);

    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, role: 'provider' }),
        credentials: 'include',
      });

      if (response.ok) {
        const data = await response.json();
        login(data.token, data.role || 'provider');
        setLocation(redirectAfterLogin);
      } else {
        const data = await response.json().catch(() => ({}));
        toast({
          title: 'Login Failed',
          description: data.error ?? 'Invalid email or password',
          variant: 'destructive',
        });
      }
    } catch {
      toast({ title: 'Error', description: 'Something went wrong', variant: 'destructive' });
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col lg:flex-row">
      <PageHead noIndex title="Provider Login | Hasi Aruba" />
      {/* ── Brand panel (desktop left / mobile top header) ─────────────── */}
      <div className="bg-primary lg:w-[45%] lg:min-h-screen flex flex-col">

        {/* Mobile compact header */}
        <div className="flex items-center gap-3 px-6 py-5 lg:hidden">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary-foreground/10 border border-primary-foreground/20">
            <span className="font-display text-lg font-bold text-primary-foreground">H</span>
          </div>
          <span className="font-display text-lg font-semibold text-primary-foreground">Hasi Aruba</span>
        </div>

        {/* Desktop full panel */}
        <div className="hidden lg:flex flex-col flex-1 px-12 pt-14 pb-12">
          {/* Logo */}
          <div className="flex items-center gap-3 mb-auto">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary-foreground/10 border border-primary-foreground/20">
              <span className="font-display text-xl font-bold text-primary-foreground">H</span>
            </div>
            <span className="font-display text-xl font-semibold text-primary-foreground">Hasi Aruba</span>
          </div>

          {/* Central content */}
          <div className="flex-1 flex flex-col justify-center py-16">
            <BrandDecoration />
            <h2 className="font-display text-3xl xl:text-4xl font-bold text-primary-foreground mt-8 leading-tight">
              {t('login.tagline')}
            </h2>
            <p className="text-primary-foreground/70 mt-3 text-base leading-relaxed max-w-xs">
              {t('login.tagline.sub')}
            </p>

            {/* Feature bullets */}
            <ul className="mt-10 space-y-3">
              {[
                t('login.feature1'),
                t('login.feature2'),
                t('login.feature3'),
              ].map((item) => (
                <li key={item} className="flex items-center gap-3 text-primary-foreground/80 text-sm">
                  <span className="h-1.5 w-1.5 rounded-full bg-primary-foreground/50 shrink-0" />
                  {item}
                </li>
              ))}
            </ul>
          </div>

          {/* Footer note */}
          <p className="text-primary-foreground/40 text-xs">
            © {new Date().getFullYear()} Hasi Aruba
          </p>
        </div>
      </div>

      {/* ── Login form panel ────────────────────────────────────────────── */}
      <div className="flex-1 flex items-center justify-center px-6 py-10 lg:py-16 bg-background">
        <div className="w-full max-w-md">

          {/* Form header */}
          <div className="mb-8">
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-foreground">
              {t('login.title')}
            </h1>
            <p className="text-muted-foreground mt-1.5">
              {t('login.subtitle')}
            </p>
          </div>

          {/* Google Sign-in */}
          {googleEnabled && (
            <>
              <Button
                type="button"
                variant="outline"
                className="w-full gap-3 h-12 text-sm font-medium"
                onClick={handleGoogleLogin}
              >
                <GoogleIcon />
                {t('google.continueWith')}
              </Button>

              <div className="relative my-6">
                <div className="absolute inset-0 flex items-center">
                  <span className="w-full border-t border-border" />
                </div>
                <div className="relative flex justify-center text-xs uppercase">
                  <span className="bg-background px-3 text-muted-foreground tracking-wider">
                    {t('google.orLogin')}
                  </span>
                </div>
              </div>
            </>
          )}

          {/* Email / password form */}
          <form onSubmit={handleSubmit} className="space-y-5">
            <div className="space-y-2">
              <Label htmlFor="email" className="text-sm font-medium">
                {t('register.field.email')}
              </Label>
              <Input
                id="email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                autoComplete="email"
                className="h-11"
                required
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="password" className="text-sm font-medium">
                  {t('register.field.password')}
                </Label>
                <Link
                  href="/provider/forgot-password"
                  className="text-xs text-primary hover:underline"
                >
                  {t('login.forgotPassword')}
                </Link>
              </div>
              <Input
                id="password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                className="h-11"
                required
              />
            </div>

            <Button
              type="submit"
              className="w-full h-11 font-semibold"
              disabled={isLoading}
            >
              {isLoading ? (lang === 'es' ? 'Iniciando sesión…' : 'Signing in…') : t('login.signIn')}
            </Button>
          </form>

          {/* Apply link */}
          <p className="text-center text-sm text-muted-foreground mt-6">
            {t('login.noAccount')}{' '}
            <Link href="/apply" className="text-primary hover:underline font-medium">
              {t('login.applyNow')}
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}

import { useState, useEffect } from 'react';
import { useLocation, Link } from 'wouter';
import { useAuth } from '@/contexts/auth-context';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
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

export default function ProviderLoginPage() {
  const [, setLocation] = useLocation();
  const { login } = useAuth();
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
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-background via-background to-secondary/5 p-4">
      <Card className="w-full max-w-md">
        <CardHeader className="text-center">
          <div className="flex items-center justify-center gap-2 mb-4">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-primary">
              <span className="font-display text-xl font-bold text-primary-foreground">H</span>
            </div>
          </div>
          <CardTitle className="text-2xl">Provider Login</CardTitle>
          <CardDescription>Sign in to access your provider dashboard</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Google Sign-in */}
          {googleEnabled && (
            <>
              <Button
                type="button"
                variant="outline"
                className="w-full gap-3 h-11"
                onClick={handleGoogleLogin}
              >
                <GoogleIcon />
                Continue with Google
              </Button>

              <div className="relative">
                <div className="absolute inset-0 flex items-center">
                  <span className="w-full border-t" />
                </div>
                <div className="relative flex justify-center text-xs uppercase">
                  <span className="bg-card px-2 text-muted-foreground">or</span>
                </div>
              </div>
            </>
          )}

          {/* Email / password */}
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="provider@example.com"
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">Password</Label>
              <Input
                id="password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>
            <Button type="submit" className="w-full" disabled={isLoading}>
              {isLoading ? 'Signing in…' : 'Sign In'}
            </Button>
          </form>

          <div className="text-center text-sm">
            <p className="text-muted-foreground">
              Not a provider yet?{' '}
              <Link href="/apply" className="text-primary hover:underline">
                Apply now
              </Link>
            </p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

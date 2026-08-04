import { useEffect, useRef } from 'react';
import { useLocation } from 'wouter';
import { useAuth } from '@/contexts/auth-context';
import { PageHead } from '@/components/PageHead';

export default function GoogleCallbackPage() {
  const { login } = useAuth();
  const [, setLocation] = useLocation();
  const called = useRef(false);

  useEffect(() => {
    if (called.current) return;
    called.current = true;

    const params = new URLSearchParams(window.location.search);
    const xcode = params.get('xcode');
    const error = params.get('error');

    if (error) {
      setLocation(`/provider/login?error=${encodeURIComponent(error)}`);
      return;
    }

    if (!xcode) {
      setLocation('/provider/login?error=google_failed');
      return;
    }

    // Exchange one-time code for JWT — never touches a URL
    fetch('/api/auth/google/exchange', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: xcode }),
    })
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((data: { token: string; isNew: boolean; name: string; email: string }) => {
        login(data.token, 'provider');
        if (data.isNew) {
          setLocation('/provider/register?mode=google');
        } else {
          setLocation('/provider/dashboard');
        }
      })
      .catch(() => {
        setLocation('/provider/login?error=google_failed');
      });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="min-h-screen flex items-center justify-center bg-background">
      <PageHead noIndex title="Signing In | Hasi Aruba" />
      <div className="text-center">
        <div className="h-10 w-10 rounded-full border-2 border-primary border-t-transparent animate-spin mx-auto mb-4" />
        <p className="text-muted-foreground text-sm">Signing you in…</p>
      </div>
    </div>
  );
}

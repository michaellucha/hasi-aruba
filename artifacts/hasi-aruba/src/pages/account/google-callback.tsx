import { useEffect, useState } from 'react';
import { useLocation, useSearch } from 'wouter';
import { useAuth } from '@/contexts/auth-context';
import { Loader2, AlertCircle } from 'lucide-react';
import { PageHead } from '@/components/PageHead';
import { Button } from '@/components/ui/button';
import { Link } from 'wouter';

export default function AccountGoogleCallbackPage() {
  const search = useSearch();
  const { login } = useAuth();
  const [, setLocation] = useLocation();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(search);
    const xcode = params.get('xcode');
    const err = params.get('error');

    if (err) {
      setError('Google sign-in was cancelled or failed. Please try again.');
      return;
    }
    if (!xcode) {
      setError('Missing exchange code. Please try signing in again.');
      return;
    }

    fetch('/api/auth/google/exchange', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: xcode }),
    })
      .then(r => r.json())
      .then((data: { token?: string; name?: string; email?: string; error?: string }) => {
        if (!data.token) { setError(data.error ?? 'Sign-in failed. Please try again.'); return; }
        login(data.token, 'customer');
        setLocation('/account');
      })
      .catch(() => setError('Connection error. Please try again.'));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="min-h-screen flex items-center justify-center px-4">
      <PageHead noIndex title="Signing in… | Hasi Aruba" />
      {error ? (
        <div className="text-center max-w-sm">
          <div className="flex justify-center mb-4">
            <AlertCircle className="h-10 w-10 text-destructive" />
          </div>
          <p className="font-semibold mb-2">Sign-in error</p>
          <p className="text-sm text-muted-foreground mb-6">{error}</p>
          <Link href="/account/login">
            <Button variant="outline">Back to sign in</Button>
          </Link>
        </div>
      ) : (
        <div className="text-center">
          <Loader2 className="h-8 w-8 animate-spin mx-auto mb-3" style={{ color: '#10A6A6' }} />
          <p className="text-muted-foreground text-sm">Signing you in…</p>
        </div>
      )}
    </div>
  );
}

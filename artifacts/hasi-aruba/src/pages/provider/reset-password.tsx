import { useState, useEffect } from 'react';
import { useLocation, Link } from 'wouter';
import { PageHead } from '@/components/PageHead';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useI18n } from '@/contexts/i18n-context';

export default function ResetPasswordPage() {
  const { lang } = useI18n();
  const [, setLocation] = useLocation();
  const token = new URLSearchParams(window.location.search).get('token') ?? '';

  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!token) {
      setError(lang === 'es' ? 'Enlace inválido o expirado.' : 'Invalid or expired reset link.');
    }
  }, [token, lang]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (password.length < 8) {
      setError(lang === 'es' ? 'La contraseña debe tener al menos 8 caracteres.' : 'Password must be at least 8 characters.');
      return;
    }
    if (password !== confirm) {
      setError(lang === 'es' ? 'Las contraseñas no coinciden.' : 'Passwords do not match.');
      return;
    }

    setIsLoading(true);
    try {
      const res = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setDone(true);
        setTimeout(() => setLocation('/provider/login'), 3000);
      } else {
        setError((data as { error?: string }).error ?? (lang === 'es' ? 'Algo salió mal.' : 'Something went wrong.'));
      }
    } catch {
      setError(lang === 'es' ? 'Error de red.' : 'Network error.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-background px-6 py-12">
      <PageHead noIndex title={lang === 'es' ? 'Nueva contraseña | Hasi Aruba' : 'Reset Password | Hasi Aruba'} />
      <div className="w-full max-w-md">
        {/* Logo */}
        <div className="flex items-center gap-2 mb-8">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary">
            <span className="font-bold text-primary-foreground text-base">H</span>
          </div>
          <span className="font-semibold text-foreground">Hasi Aruba</span>
        </div>

        {done ? (
          <div className="rounded-xl border border-border bg-card p-6 text-center space-y-4">
            <div className="flex justify-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-green-100">
                <svg className="h-6 w-6 text-green-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                </svg>
              </div>
            </div>
            <h1 className="font-display text-xl font-bold text-foreground">
              {lang === 'es' ? '¡Contraseña actualizada!' : 'Password updated!'}
            </h1>
            <p className="text-sm text-muted-foreground">
              {lang === 'es' ? 'Redirigiendo al inicio de sesión…' : 'Redirecting to login…'}
            </p>
          </div>
        ) : (
          <div className="space-y-6">
            <div>
              <h1 className="font-display text-2xl font-bold text-foreground">
                {lang === 'es' ? 'Nueva contraseña' : 'Set a new password'}
              </h1>
              <p className="text-sm text-muted-foreground mt-1.5">
                {lang === 'es' ? 'Elige una contraseña segura de al menos 8 caracteres.' : 'Choose a strong password with at least 8 characters.'}
              </p>
            </div>

            <form onSubmit={handleSubmit} className="space-y-5">
              <div className="space-y-2">
                <Label htmlFor="password" className="text-sm font-medium">
                  {lang === 'es' ? 'Nueva contraseña' : 'New password'}
                </Label>
                <Input
                  id="password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="new-password"
                  className="h-11"
                  required
                  minLength={8}
                  disabled={!token}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="confirm" className="text-sm font-medium">
                  {lang === 'es' ? 'Confirmar contraseña' : 'Confirm password'}
                </Label>
                <Input
                  id="confirm"
                  type="password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  autoComplete="new-password"
                  className="h-11"
                  required
                  disabled={!token}
                />
              </div>

              {error && <p className="text-sm text-destructive">{error}</p>}

              <Button
                type="submit"
                className="w-full h-11 font-semibold"
                disabled={isLoading || !token}
              >
                {isLoading
                  ? (lang === 'es' ? 'Guardando…' : 'Saving…')
                  : (lang === 'es' ? 'Guardar nueva contraseña' : 'Save new password')}
              </Button>
            </form>

            <p className="text-center text-sm text-muted-foreground">
              <Link href="/provider/login" className="text-primary hover:underline font-medium">
                {lang === 'es' ? '← Volver al inicio de sesión' : '← Back to login'}
              </Link>
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

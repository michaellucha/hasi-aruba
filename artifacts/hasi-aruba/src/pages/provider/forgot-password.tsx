import { useState } from 'react';
import { Link } from 'wouter';
import { PageHead } from '@/components/PageHead';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useI18n } from '@/contexts/i18n-context';

export default function ForgotPasswordPage() {
  const { lang } = useI18n();
  const [email, setEmail] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setError('');
    try {
      const res = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      if (res.ok || res.status === 404) {
        // Always show success to prevent email enumeration
        setSubmitted(true);
      } else {
        const data = await res.json().catch(() => ({}));
        setError((data as { error?: string }).error ?? (lang === 'es' ? 'Algo salió mal. Inténtalo de nuevo.' : 'Something went wrong. Please try again.'));
      }
    } catch {
      setError(lang === 'es' ? 'Error de red. Inténtalo de nuevo.' : 'Network error. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-background px-6 py-12">
      <PageHead noIndex title={lang === 'es' ? 'Recuperar contraseña | Hasi Aruba' : 'Forgot Password | Hasi Aruba'} />
      <div className="w-full max-w-md">
        {/* Logo */}
        <div className="flex items-center gap-2 mb-8">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary">
            <span className="font-bold text-primary-foreground text-base">H</span>
          </div>
          <span className="font-semibold text-foreground">Hasi Aruba</span>
        </div>

        {submitted ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-border bg-card p-6 text-center">
              <div className="flex justify-center mb-4">
                <div className="flex h-12 w-12 items-center justify-center rounded-full bg-green-100">
                  <svg className="h-6 w-6 text-green-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                  </svg>
                </div>
              </div>
              <h1 className="font-display text-xl font-bold text-foreground mb-2">
                {lang === 'es' ? 'Revisa tu correo' : 'Check your email'}
              </h1>
              <p className="text-sm text-muted-foreground leading-relaxed">
                {lang === 'es'
                  ? `Si existe una cuenta con ${email}, recibirás un enlace para restablecer tu contraseña en los próximos minutos.`
                  : `If an account exists for ${email}, you'll receive a password reset link within a few minutes.`}
              </p>
              <p className="text-xs text-muted-foreground mt-3">
                {lang === 'es' ? 'El enlace expira en 1 hora.' : 'The link expires in 1 hour.'}
              </p>
            </div>
            <p className="text-center text-sm text-muted-foreground">
              <Link href="/provider/login" className="text-primary hover:underline font-medium">
                {lang === 'es' ? '← Volver al inicio de sesión' : '← Back to login'}
              </Link>
            </p>
          </div>
        ) : (
          <div className="space-y-6">
            <div>
              <h1 className="font-display text-2xl font-bold text-foreground">
                {lang === 'es' ? 'Recuperar contraseña' : 'Forgot your password?'}
              </h1>
              <p className="text-sm text-muted-foreground mt-1.5">
                {lang === 'es'
                  ? 'Ingresa tu correo y te enviaremos un enlace para restablecer tu contraseña.'
                  : 'Enter your email and we\'ll send you a link to reset your password.'}
              </p>
            </div>

            <form onSubmit={handleSubmit} className="space-y-5">
              <div className="space-y-2">
                <Label htmlFor="email" className="text-sm font-medium">
                  {lang === 'es' ? 'Correo electrónico' : 'Email address'}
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

              {error && (
                <p className="text-sm text-destructive">{error}</p>
              )}

              <Button
                type="submit"
                className="w-full h-11 font-semibold"
                disabled={isLoading}
              >
                {isLoading
                  ? (lang === 'es' ? 'Enviando…' : 'Sending…')
                  : (lang === 'es' ? 'Enviar enlace de recuperación' : 'Send reset link')}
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

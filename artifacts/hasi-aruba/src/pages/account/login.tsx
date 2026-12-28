import { useEffect, useId, useState } from 'react';
import { Link, useLocation, useSearch } from 'wouter';
import { Eye, EyeOff, Loader2, MessageCircle } from 'lucide-react';
import { useAuth } from '@/contexts/auth-context';
import { useI18n } from '@/contexts/i18n-context';
import { BODY, BTN_PRIMARY, BTN_QUIET, CARD, CustomerShell, FIELD, GoogleMark, LABEL } from '@/components/customer/coast';

/**
 * Customer sign-in (Coastline). WhatsApp comes first: most customers only use WhatsApp, and their
 * account is their number. Google and email with a password stay for the others.
 */
export default function AccountLoginPage() {
  const { login } = useAuth();
  const { t, lang } = useI18n();
  const [, setLocation] = useLocation();
  const search = useSearch();
  const redirectTo = new URLSearchParams(search).get('redirect') ?? '/account';
  const id = useId();

  // "Continue with WhatsApp": the customer sends a ready-made message and the Hasi bot answers
  // with a one-time link that opens their account. Shown only when WhatsApp is connected.
  const [config, setConfig] = useState<{ googleEnabled?: boolean; whatsappNumber?: string | null } | null>(null);
  useEffect(() => {
    fetch('/api/auth/config').then(r => r.json()).then(setConfig).catch(() => setConfig({}));
  }, []);
  const waHref = config?.whatsappNumber
    ? `https://wa.me/${config.whatsappNumber}?text=${encodeURIComponent(lang === 'es' ? 'Hasi: mi cuenta' : 'Hasi: my account')}`
    : null;
  const showGoogle = !!config && config.googleEnabled !== false;

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setServerError(null);
    const next: typeof errors = {};
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) next.email = t('cs.login.emailBad');
    if (!password) next.password = t('cs.login.pwMissing');
    setErrors(next);
    if (next.email || next.password) {
      document.getElementById(next.email ? `${id}-email` : `${id}-pw`)?.focus();
      return;
    }
    setLoading(true);
    try {
      const res = await fetch('/api/auth/customer/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim(), password }),
      });
      const json = await res.json().catch(() => ({})) as { token?: string; error?: string };
      if (!res.ok || !json.token) {
        setServerError(/google/i.test(json.error ?? '') ? t('cs.login.useGoogle')
          : res.status === 401 || res.status === 400 ? t('cs.login.wrong') : t('cs.acct.connection'));
        return;
      }
      login(json.token, 'customer');
      setLocation(redirectTo);
    } catch {
      setServerError(t('cs.acct.connection'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <CustomerShell signedOut title={`${t('cs.login.title')} | Hasi Aruba`}>
      <main className="flex flex-1 items-start justify-center px-4 py-10 sm:py-14">
        <div className="w-full max-w-sm">
          <h1 className="font-display text-[28px] font-bold leading-tight text-hasi-navy sm:text-3xl">{t('cs.login.title')}</h1>
          <p className={`mt-1 ${BODY}`}>{t('cs.login.sub')}</p>

          <div className={`${CARD} mt-6 p-5`}>
            {waHref && (
              <>
                <a href={waHref} className={BTN_PRIMARY}>
                  <MessageCircle className="h-5 w-5" aria-hidden="true" />{t('cs.acct.continueWhatsapp')}
                </a>
                <p className={`mt-2 text-center ${BODY}`}>{t('cs.acct.continueWhatsappHint')}</p>
              </>
            )}
            {showGoogle && (
              <button type="button" onClick={() => { window.location.href = '/api/auth/customer/google'; }} className={`${BTN_QUIET} min-h-[52px] w-full ${waHref ? 'mt-4' : ''}`}>
                <GoogleMark />{t('cs.login.google')}
              </button>
            )}

            {(waHref || showGoogle) && (
              <p className="my-5 flex items-center gap-3 text-sm text-[#3E546A]">
                <span className="h-px flex-1 bg-hasi-line" />{t('cs.login.orEmail')}<span className="h-px flex-1 bg-hasi-line" />
              </p>
            )}

            <form onSubmit={onSubmit} noValidate className="space-y-4">
              <div>
                <label htmlFor={`${id}-email`} className={LABEL}>{t('cs.login.email')}</label>
                <input
                  id={`${id}-email`} type="email" autoComplete="email" inputMode="email" value={email}
                  onChange={e => { setEmail(e.target.value); setErrors(x => ({ ...x, email: undefined })); }}
                  aria-invalid={!!errors.email} aria-describedby={errors.email ? `${id}-email-err` : undefined}
                  className={`${FIELD} mt-1.5 ${errors.email ? 'border-[#A32D1E]' : ''}`}
                />
                {errors.email && <p id={`${id}-email-err`} className="mt-1.5 text-sm text-[#A32D1E]">{errors.email}</p>}
              </div>
              <div>
                <label htmlFor={`${id}-pw`} className={LABEL}>{t('cs.login.password')}</label>
                <div className="relative mt-1.5">
                  <input
                    id={`${id}-pw`} type={showPw ? 'text' : 'password'} autoComplete="current-password" value={password}
                    onChange={e => { setPassword(e.target.value); setErrors(x => ({ ...x, password: undefined })); }}
                    aria-invalid={!!errors.password} aria-describedby={errors.password ? `${id}-pw-err` : undefined}
                    className={`${FIELD} pr-12 ${errors.password ? 'border-[#A32D1E]' : ''}`}
                  />
                  <button
                    type="button" onClick={() => setShowPw(p => !p)} aria-pressed={showPw} aria-label={t('cs.login.showPw')}
                    className="absolute right-0.5 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-[10px] text-[#3E546A] hover:text-hasi-navy focus-visible:outline-2 focus-visible:outline-hasi-turquoise"
                  >
                    {showPw ? <EyeOff className="h-5 w-5" aria-hidden="true" /> : <Eye className="h-5 w-5" aria-hidden="true" />}
                  </button>
                </div>
                {errors.password && <p id={`${id}-pw-err`} className="mt-1.5 text-sm text-[#A32D1E]">{errors.password}</p>}
              </div>
              {serverError && <p role="alert" className="text-[15px] text-[#A32D1E]">{serverError}</p>}
              <button type="submit" disabled={loading} className={waHref ? `${BTN_QUIET} min-h-[52px] w-full` : BTN_PRIMARY}>
                {loading ? <Loader2 className="h-5 w-5 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : t('cs.login.submit')}
              </button>
            </form>
          </div>

          <p className={`mt-5 text-center ${BODY}`}>
            {t('cs.login.noAccount')}{' '}
            <Link href="/account/register" className="inline-flex min-h-11 items-center font-semibold text-hasi-aqua-ink underline underline-offset-4">{t('cs.login.create')}</Link>
          </p>
        </div>
      </main>
    </CustomerShell>
  );
}

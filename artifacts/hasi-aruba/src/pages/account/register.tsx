import { useEffect, useId, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { Eye, EyeOff, Loader2, MessageCircle } from 'lucide-react';
import { useAuth } from '@/contexts/auth-context';
import { useI18n } from '@/contexts/i18n-context';
import { BODY, BTN_PRIMARY, BTN_QUIET, CARD, CustomerShell, FIELD, GoogleMark, LABEL } from '@/components/customer/coast';

type Field = 'name' | 'email' | 'password';

/**
 * Create a customer account (Coastline). A WhatsApp customer needs no form: their account is made
 * from their number, so WhatsApp is offered first. Google and email with a password stay.
 */
export default function AccountRegisterPage() {
  const { login } = useAuth();
  const { t, lang } = useI18n();
  const [, setLocation] = useLocation();
  const id = useId();

  const [config, setConfig] = useState<{ googleEnabled?: boolean; whatsappNumber?: string | null } | null>(null);
  useEffect(() => {
    fetch('/api/auth/config').then(r => r.json()).then(setConfig).catch(() => setConfig({}));
  }, []);
  const waHref = config?.whatsappNumber
    ? `https://wa.me/${config.whatsappNumber}?text=${encodeURIComponent(lang === 'es' ? 'Hasi: mi cuenta' : 'Hasi: my account')}`
    : null;
  const showGoogle = !!config && config.googleEnabled !== false;

  const [values, setValues] = useState<Record<Field, string>>({ name: '', email: '', password: '' });
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [showPw, setShowPw] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const set = (f: Field) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setValues(v => ({ ...v, [f]: e.target.value }));
    setErrors(x => ({ ...x, [f]: undefined }));
  };

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setServerError(null);
    const next: typeof errors = {};
    if (values.name.trim().length < 2) next.name = t('cs.reg.nameBad');
    if (!/^\S+@\S+\.\S+$/.test(values.email.trim())) next.email = t('cs.login.emailBad');
    if (values.password.length < 8) next.password = t('cs.reg.pwShort');
    setErrors(next);
    const first = (['name', 'email', 'password'] as Field[]).find(f => next[f]);
    if (first) { document.getElementById(`${id}-${first}`)?.focus(); return; }
    setLoading(true);
    try {
      const res = await fetch('/api/auth/customer/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: values.name.trim(), email: values.email.trim(), password: values.password }),
      });
      const json = await res.json().catch(() => ({})) as { token?: string; error?: string };
      if (!res.ok || !json.token) {
        setServerError(res.status === 409 ? t('cs.reg.exists') : t('cs.acct.connection'));
        return;
      }
      login(json.token, 'customer');
      setLocation('/account');
    } catch {
      setServerError(t('cs.acct.connection'));
    } finally {
      setLoading(false);
    }
  };

  const field = (f: Field, label: string, props: React.InputHTMLAttributes<HTMLInputElement>, hint?: string) => (
    <div>
      <label htmlFor={`${id}-${f}`} className={LABEL}>{label}</label>
      <div className="relative mt-1.5">
        <input
          id={`${id}-${f}`} value={values[f]} onChange={set(f)} aria-invalid={!!errors[f]}
          aria-describedby={errors[f] ? `${id}-${f}-err` : hint ? `${id}-${f}-hint` : undefined}
          className={`${FIELD} ${f === 'password' ? 'pr-12' : ''} ${errors[f] ? 'border-[#A32D1E]' : ''}`}
          {...props}
        />
        {f === 'password' && (
          <button
            type="button" onClick={() => setShowPw(p => !p)} aria-pressed={showPw} aria-label={t('cs.login.showPw')}
            className="absolute right-0.5 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-[10px] text-[#3E546A] hover:text-hasi-navy focus-visible:outline-2 focus-visible:outline-hasi-turquoise"
          >
            {showPw ? <EyeOff className="h-5 w-5" aria-hidden="true" /> : <Eye className="h-5 w-5" aria-hidden="true" />}
          </button>
        )}
      </div>
      {errors[f]
        ? <p id={`${id}-${f}-err`} className="mt-1.5 text-sm text-[#A32D1E]">{errors[f]}</p>
        : hint && <p id={`${id}-${f}-hint`} className="mt-1.5 text-sm text-[#3E546A]">{hint}</p>}
    </div>
  );

  return (
    <CustomerShell signedOut title={`${t('cs.reg.title')} | Hasi Aruba`}>
      <main className="flex flex-1 items-start justify-center px-4 py-10 sm:py-14">
        <div className="w-full max-w-sm">
          <h1 className="font-display text-[28px] font-bold leading-tight text-hasi-navy sm:text-3xl">{t('cs.reg.title')}</h1>
          <p className={`mt-1 ${BODY}`}>{t('cs.reg.sub')}</p>

          <div className={`${CARD} mt-6 p-5`}>
            {waHref && (
              <>
                <a href={waHref} className={BTN_PRIMARY}>
                  <MessageCircle className="h-5 w-5" aria-hidden="true" />{t('cs.acct.continueWhatsapp')}
                </a>
                <p className={`mt-2 text-center ${BODY}`}>{t('cs.reg.waHint')}</p>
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
              {field('name', t('cs.reg.name'), { autoComplete: 'name' })}
              {field('email', t('cs.login.email'), { type: 'email', autoComplete: 'email', inputMode: 'email' })}
              {field('password', t('cs.login.password'), { type: showPw ? 'text' : 'password', autoComplete: 'new-password' }, t('cs.reg.pwHint'))}
              {serverError && <p role="alert" className="text-[15px] text-[#A32D1E]">{serverError}</p>}
              <button type="submit" disabled={loading} className={waHref ? `${BTN_QUIET} min-h-[52px] w-full` : BTN_PRIMARY}>
                {loading ? <Loader2 className="h-5 w-5 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : t('cs.reg.submit')}
              </button>
              <p className="text-center text-sm text-[#3E546A]">
                {t('cs.reg.agree')}{' '}
                <Link href="/terms" className="-mx-[3px] inline-block px-[3px] py-3 underline underline-offset-2">{t('cs.reg.terms')}</Link> {t('cs.reg.and')}{' '}
                <Link href="/privacy" className="-mx-[3px] inline-block px-[3px] py-3 underline underline-offset-2">{t('cs.reg.privacy')}</Link>.
              </p>
            </form>
          </div>

          <p className={`mt-5 text-center ${BODY}`}>
            {t('cs.reg.haveAccount')}{' '}
            <Link href="/account/login" className="inline-flex min-h-11 items-center font-semibold text-hasi-aqua-ink underline underline-offset-4">{t('cs.login.submit')}</Link>
          </p>
        </div>
      </main>
    </CustomerShell>
  );
}

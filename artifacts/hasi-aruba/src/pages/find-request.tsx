import { useState } from 'react';
import { Link } from 'wouter';
import { useI18n } from '@/contexts/i18n-context';
import { PageHead } from '@/components/PageHead';
import { ArrowRight, Check, Loader2, MailCheck } from 'lucide-react';
import { BTN_PRIMARY, CARD, FIELD, LABEL } from '@/components/customer/coast';
import { OVERLAP, PageBand, PublicPage } from '@/components/island/page';

const COPY = {
  en: { private: 'For your privacy we only send the link to the email used on the request.', sent: 'Check your email', mine: 'Requests on this device' },
  es: { private: 'Por tu privacidad, solo enviamos el enlace al correo usado en la solicitud.', sent: 'Revisa tu correo', mine: 'Solicitudes en este dispositivo' },
} as const;

export default function FindRequestPage() {
  const { t, lang } = useI18n();
  const c = COPY[lang];
  const [email, setEmail] = useState('');
  const [requestNumber, setRequestNumber] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;
    setSubmitting(true);
    const body: Record<string, string> = { email: email.trim() };
    if (requestNumber.trim()) body.requestNumber = requestNumber.trim();
    try {
      await fetch('/api/requests/find', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    } catch {
      // Always show the generic success message — never reveal server errors
    } finally {
      setSubmitting(false);
      setDone(true);
    }
  };

  return (
    <PublicPage>
      <PageHead noIndex title="Find Request | Hasi Aruba" />
      <PageBand slim lift title={t('findRequest.title')} lede={t('findRequest.subtitle')} />

      <div className={`mx-auto w-full max-w-[560px] px-5 min-[701px]:px-6 ${OVERLAP} pb-14 md:pb-20`}>
        <div className={`${CARD} p-5 sm:p-8`}>
          {done ? (
            <div role="status" className="py-4 text-center">
              <span aria-hidden="true" className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-hasi-warm-yellow text-hasi-navy">
                <Check strokeWidth={3} className="h-7 w-7" />
              </span>
              <h2 className="mt-5 font-display text-[23px] font-bold leading-[1.15] tracking-[-0.025em] text-hasi-navy">{c.sent}</h2>
              <p className="mx-auto mt-2 max-w-[40ch] text-[16px] leading-[1.55] text-[#3E546A]">{t('findRequest.success')}</p>
              <p className="mt-4">
                <Link href="/my-requests" className="text-link">
                  {c.mine}
                  <ArrowRight aria-hidden="true" className="h-4 w-4" />
                </Link>
              </p>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-6">
              <div className="space-y-2">
                <label htmlFor="find-email" className={LABEL}>{t('findRequest.email')}</label>
                <input
                  id="find-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="email@example.com"
                  autoComplete="email"
                  inputMode="email"
                  className={FIELD}
                  required
                />
              </div>
              <div className="space-y-2">
                <label htmlFor="find-number" className={LABEL}>{t('findRequest.requestNumber')}</label>
                <input
                  id="find-number"
                  type="text"
                  value={requestNumber}
                  onChange={(e) => setRequestNumber(e.target.value)}
                  placeholder={t('findRequest.requestNumber.placeholder')}
                  autoCapitalize="characters"
                  className={FIELD}
                />
              </div>
              <button type="submit" className={`${BTN_PRIMARY} disabled:cursor-not-allowed`} disabled={submitting || !email.trim()}>
                {submitting ? (
                  <>
                    <Loader2 aria-hidden="true" className="h-5 w-5 animate-spin motion-reduce:animate-none" />
                    {t('findRequest.sending')}
                  </>
                ) : (
                  <>
                    <MailCheck aria-hidden="true" className="h-5 w-5" />
                    {t('findRequest.submit')}
                  </>
                )}
              </button>
              <p className="text-[14px] leading-[1.5] text-[#3E546A]">{c.private}</p>
            </form>
          )}
        </div>
      </div>
    </PublicPage>
  );
}

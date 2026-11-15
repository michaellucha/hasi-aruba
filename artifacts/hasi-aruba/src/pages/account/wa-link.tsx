import { useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'wouter';
import { AlertCircle, Loader2, MessageCircle } from 'lucide-react';
import { useAuth } from '@/contexts/auth-context';
import { useI18n } from '@/contexts/i18n-context';
import { PageHead } from '@/components/PageHead';
import { BODY, BTN_PRIMARY, CARD } from '@/components/customer/coast';

/** Tokens already sent to the server in this page load (the link works once; never post it twice). */
const started = new Set<string>();

/**
 * Opens the customer's account from the one-time link the Hasi bot sent in their WhatsApp chat.
 * The token is spent by a POST from this page, then leaves the address bar.
 */
export default function AccountWhatsappLinkPage() {
  const { token } = useParams<{ token: string }>();
  const { login } = useAuth();
  const { t, lang } = useI18n();
  const [, setLocation] = useLocation();
  const [failed, setFailed] = useState(false);
  const [waNumber, setWaNumber] = useState<string | null>(null);

  useEffect(() => {
    if (!token || started.has(token)) return;
    started.add(token);
    fetch('/api/auth/customer/whatsapp-link', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    })
      .then(async r => ({ ok: r.ok, data: await r.json().catch(() => ({})) as { token?: string } }))
      .then(({ ok, data }) => {
        if (!ok || !data.token) { setFailed(true); return; }
        login(data.token, 'customer');
        setLocation('/account', { replace: true });
      })
      .catch(() => setFailed(true));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  // For "get a new link": the Hasi WhatsApp number, when WhatsApp is connected.
  useEffect(() => {
    if (!failed) return;
    fetch('/api/auth/config').then(r => r.json()).then((c: { whatsappNumber?: string | null }) => setWaNumber(c.whatsappNumber ?? null)).catch(() => {});
  }, [failed]);

  const newLink = waNumber ? `https://wa.me/${waNumber}?text=${encodeURIComponent(lang === 'es' ? 'Hasi: mi cuenta' : 'Hasi: my account')}` : null;

  return (
    <div className="flex min-h-screen items-center justify-center bg-hasi-sand px-4">
      <PageHead noIndex title="Hasi Aruba" />
      {failed ? (
        <div role="alert" className={`${CARD} w-full max-w-sm p-6 text-center`}>
          <AlertCircle className="mx-auto mb-3 h-10 w-10 text-hasi-amber-ink" aria-hidden="true" />
          <h1 className="font-display text-xl font-bold text-hasi-navy">{t('cs.acct.linkExpired')}</h1>
          <p className={`mt-1 ${BODY}`}>{t('cs.acct.linkExpiredHint')}</p>
          {newLink && (
            <a href={newLink} className={`${BTN_PRIMARY} mt-5`}>
              <MessageCircle className="h-5 w-5" aria-hidden="true" />{t('cs.acct.newLink')}
            </a>
          )}
          <Link href="/account/login" className="mt-3 inline-flex min-h-11 items-center justify-center text-sm font-semibold text-hasi-aqua-ink underline-offset-4 hover:underline">{t('cs.acct.otherSignIn')}</Link>
        </div>
      ) : (
        <div className="text-center" aria-busy="true">
          <Loader2 className="mx-auto mb-3 h-8 w-8 animate-spin text-hasi-turquoise motion-reduce:animate-none" aria-hidden="true" />
          <p className={BODY}>{t('cs.acct.opening')}</p>
        </div>
      )}
    </div>
  );
}

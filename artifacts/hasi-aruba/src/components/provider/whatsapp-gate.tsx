import { ReactNode, useCallback, useEffect, useState } from 'react';
import { Link } from 'wouter';
import { MessageCircle, LogOut } from 'lucide-react';
import { useI18n } from '@/contexts/i18n-context';
import { useAuth } from '@/contexts/auth-context';

/**
 * WhatsApp is required for Hasi providers (Michael, 18 Nov 2026). Until the provider has proven the WhatsApp
 * number on their profile (a one-time code sent from it), the portal shows this one step instead of the page.
 * Profile and money pages stay open (to fix the number, and to see and pay Hasi fees). Connecting also turns
 * job alerts on, so offers, reminders and messages reach them on WhatsApp.
 */

type Me = { whatsapp: string | null; whatsappVerified: boolean; whatsappRequired?: boolean };

const OPEN_PATHS = ['/provider/me', '/provider/profile', '/provider/money', '/provider/earnings', '/provider/balance', '/provider/statements', '/provider/invoices', '/provider/direct/invoices'];
const isOpenPath = (path: string) => OPEN_PATHS.some((p) => path === p || path.startsWith(p + '/'));

export function WhatsappGate({ path, children }: { path: string; children: ReactNode }) {
  const { token, logout } = useAuth();
  const { t } = useI18n();
  const [me, setMe] = useState<Me | null>(null);
  const [code, setCode] = useState<{ message: string; waLink: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const r = await fetch('/api/provider/me/profile', { headers: { Authorization: `Bearer ${token}` } });
      if (!r.ok) return;
      const d = await r.json() as Me;
      setMe({ whatsapp: d.whatsapp ?? null, whatsappVerified: !!d.whatsappVerified, whatsappRequired: d.whatsappRequired !== false });
    } catch { /* keep the page usable when the check itself fails */ }
  }, [token]);

  useEffect(() => { void load(); }, [load]);
  // While a code is out, look every few seconds whether it arrived (the provider sends it from WhatsApp).
  useEffect(() => {
    if (!code || me?.whatsappVerified) return;
    const id = window.setInterval(() => { void load(); }, 4000);
    return () => window.clearInterval(id);
  }, [code, me?.whatsappVerified, load]);

  if (!me || !me.whatsappRequired || me.whatsappVerified || isOpenPath(path)) return <>{children}</>;

  const getCode = async () => {
    if (!token) return;
    setBusy(true); setError(null);
    try {
      const r = await fetch('/api/provider/me/whatsapp/verify-code', { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
      if (!r.ok) throw new Error('code');
      const d = await r.json() as { message: string; waLink: string | null };
      setCode({ message: d.message, waLink: d.waLink });
    } catch { setError(t('wa.gate.error')); } finally { setBusy(false); }
  };

  return (
    <section aria-labelledby="wa-gate-title" className="mx-auto max-w-lg py-4 sm:py-8">
      <div className="rounded-[20px] border border-hasi-line bg-white p-5 sm:p-7 shadow-sm">
        <span className="flex h-12 w-12 items-center justify-center rounded-[14px_14px_14px_4px] bg-emerald-600 text-white">
          <MessageCircle className="h-6 w-6" aria-hidden="true" />
        </span>
        <h1 id="wa-gate-title" className="mt-4 font-display text-xl font-bold text-hasi-navy sm:text-2xl">{t('wa.gate.title')}</h1>
        <p className="mt-2 text-[15px] leading-relaxed text-muted-foreground">{t('wa.gate.why')}</p>

        {/* One step: send a code from the WhatsApp they work with; that phone's number becomes their WhatsApp. */}
        <div className="mt-5 space-y-3">
          <p className="text-[15px] text-hasi-navy">{t('wa.gate.fromPhone')}</p>
          {!code ? (
            <button type="button" onClick={() => void getCode()} disabled={busy}
              className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 text-[15px] font-semibold text-white transition-colors duration-150 hover:bg-emerald-700 disabled:opacity-50">
              <MessageCircle className="h-5 w-5" aria-hidden="true" />{busy ? t('wa.gate.getting') : t('wa.gate.connect')}
            </button>
          ) : (
            <div className="space-y-3" aria-live="polite">
              {code.waLink && (
                <a href={code.waLink} target="_blank" rel="noreferrer"
                  className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 text-[15px] font-semibold text-white hover:bg-emerald-700">
                  <MessageCircle className="h-5 w-5" aria-hidden="true" />{t('wa.gate.open')}
                </a>
              )}
              <p className="text-sm text-muted-foreground">{t('wa.gate.pressSend')}</p>
              <details className="text-sm text-muted-foreground">
                <summary className="min-h-[44px] cursor-pointer py-2">{t('wa.gate.orType')}</summary>
                <div className="select-all break-all rounded-lg border border-hasi-line bg-hasi-sand px-3 py-2 font-mono text-[15px] text-hasi-navy">{code.message}</div>
              </details>
              <button type="button" onClick={() => void load()} className="min-h-[44px] text-sm font-medium text-hasi-aqua-ink underline">{t('wa.gate.check')}</button>
            </div>
          )}
        </div>
        {error && <p role="alert" className="mt-4 text-sm text-red-700">{error}</p>}
      </div>
      <div className="mt-4 flex flex-wrap items-center justify-center gap-x-5 text-sm">
        <Link href="/provider/money" className="inline-flex min-h-[44px] items-center text-muted-foreground underline">{t('wa.gate.money')}</Link>
        <button type="button" onClick={() => { logout(); window.location.href = '/'; }} className="inline-flex min-h-[44px] items-center gap-1.5 text-muted-foreground underline">
          <LogOut className="h-4 w-4" aria-hidden="true" />{t('pw.logout')}
        </button>
      </div>
    </section>
  );
}

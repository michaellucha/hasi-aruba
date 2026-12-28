import { useState, useEffect, useId } from 'react';
import { useLocation } from 'wouter';
import { AlertCircle, CheckCircle2, Loader2, LogOut, MessageCircle } from 'lucide-react';
import { useAuth } from '@/contexts/auth-context';
import { useI18n } from '@/contexts/i18n-context';
import { PhoneInput } from '@/components/ui/phone-input';
import { BODY, BTN_PRIMARY, BTN_QUIET, CARD, CustomerBand, CustomerShell, FIELD, LABEL, PHONE } from '@/components/customer/coast';

/**
 * The customer's profile (Coastline): name, email, phone and language; the WhatsApp number
 * connected to the account (or the way to connect one); sign out.
 */

interface CustomerAccount {
  id: string; email: string | null; name: string; phone?: string; preferredLanguage: string; hasPassword: boolean; googleLinked: boolean;
  /** The WhatsApp number connected to this account ("+297 555 1234"), proven by a message from it. */
  whatsapp?: string | null;
}

export default function AccountProfilePage() {
  const { token, logout } = useAuth();
  const { t } = useI18n();
  const [, setLocation] = useLocation();
  const id = useId();
  const [account, setAccount] = useState<CustomerAccount | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [form, setForm] = useState({ name: '', phone: '', preferredLanguage: 'en' });
  const [connecting, setConnecting] = useState(false);
  const [connect, setConnect] = useState<{ code: string; waLink: string | null } | null>(null);
  const [connectError, setConnectError] = useState(false);
  const [checking, setChecking] = useState(false);

  const authHeaders = { Authorization: `Bearer ${token}` };

  const load = () => fetch('/api/customer/me', { headers: authHeaders })
    .then(r => { if (!r.ok) throw new Error(String(r.status)); return r.json() as Promise<CustomerAccount>; });

  useEffect(() => {
    if (!token) return;
    load()
      .then(me => {
        setAccount(me);
        setForm({ name: me.name, phone: me.phone ?? '', preferredLanguage: me.preferredLanguage });
      })
      .catch(() => setFailed(true))
      .finally(() => setLoading(false));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) { document.getElementById(`${id}-name`)?.focus(); return; }
    setSaving(true); setSaved(false); setSaveError(false);
    try {
      const res = await fetch('/api/customer/me', {
        method: 'PATCH',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      if (res.ok) { setSaved(true); setTimeout(() => setSaved(false), 4000); } else setSaveError(true);
    } catch {
      setSaveError(true);
    } finally {
      setSaving(false);
    }
  };

  const handleLogout = () => { logout(); setLocation('/'); };

  // A one-time code; sending it from their WhatsApp connects that number to this account.
  const handleConnectWhatsapp = async () => {
    setConnecting(true); setConnectError(false);
    try {
      const res = await fetch('/api/customer/whatsapp/connect-code', { method: 'POST', headers: { ...authHeaders, 'Content-Type': 'application/json' }, body: '{}' });
      const data = await res.json() as { code?: string; waLink?: string | null };
      if (!res.ok || !data.code) { setConnectError(true); return; }
      setConnect({ code: data.code, waLink: data.waLink ?? null });
    } catch {
      setConnectError(true);
    } finally {
      setConnecting(false);
    }
  };

  // After sending the code in WhatsApp: look whether the number is on the account now.
  const handleCheckConnected = async () => {
    setChecking(true);
    try {
      const me = await load();
      setAccount(me);
      if (me.whatsapp) setConnect(null);
    } catch { /* stays as it is; they can try again */ } finally {
      setChecking(false);
    }
  };

  if (loading || failed) {
    return (
      <CustomerShell title={`${t('cs.profile.title')} | Hasi Aruba`}>
        <main className="flex flex-1 items-center justify-center px-4 py-16" aria-busy={loading}>
          {loading ? (
            <div className="flex items-center gap-3 text-[#3E546A]">
              <Loader2 className="h-5 w-5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
              <span>{t('common.loading')}</span>
            </div>
          ) : (
            <div role="alert" className={`${CARD} w-full max-w-sm p-6 text-center`}>
              <AlertCircle className="mx-auto mb-3 h-10 w-10 text-hasi-amber-ink" aria-hidden="true" />
              <p className="font-display text-lg font-semibold text-hasi-navy">{t('cs.home.loadError')}</p>
              <button type="button" onClick={() => window.location.reload()} className={`${BTN_PRIMARY} mt-5`}>{t('cs.home.reload')}</button>
            </div>
          )}
        </main>
      </CustomerShell>
    );
  }

  return (
    <CustomerShell title={`${t('cs.profile.title')} | Hasi Aruba`}>
      <main className="flex-1">
        <CustomerBand back={{ href: '/account', label: t('cs.home.title') }} title={t('cs.profile.title')} />

        <div className="relative mx-auto -mt-8 max-w-2xl space-y-4 px-4 pb-14 sm:px-6">
          {/* ── Details ── */}
          <form onSubmit={handleSave} noValidate className={`${CARD} space-y-4 p-5`}>
            <div>
              <label htmlFor={`${id}-name`} className={LABEL}>{t('cs.profile.name')}</label>
              <input id={`${id}-name`} autoComplete="name" value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} className={`${FIELD} mt-1.5`} />
            </div>
            <div>
              <label htmlFor={`${id}-email`} className={LABEL}>{t('cs.login.email')}</label>
              <input id={`${id}-email`} value={account?.email ?? ''} placeholder={t('cs.acct.noEmail')} disabled aria-describedby={`${id}-email-hint`} className={`${FIELD} mt-1.5`} />
              <p id={`${id}-email-hint`} className="mt-1.5 text-sm text-[#3E546A]">{t(account?.email ? 'cs.profile.emailFixed' : 'cs.profile.emailNone')}</p>
            </div>
            <div role="group" aria-labelledby={`${id}-phone`}>
              <p id={`${id}-phone`} className={LABEL}>{t('cs.profile.phone')} <span className="font-normal text-[#3E546A]">{t('cs.profile.optional')}</span></p>
              <PhoneInput value={form.phone} onChange={v => setForm(f => ({ ...f, phone: v }))} className={`mt-1.5 ${PHONE}`} />
            </div>
            <div>
              <label htmlFor={`${id}-lang`} className={LABEL}>{t('cs.profile.language')}</label>
              <select id={`${id}-lang`} value={form.preferredLanguage} onChange={e => setForm(f => ({ ...f, preferredLanguage: e.target.value }))} className={`${FIELD} mt-1.5`}>
                <option value="en">English</option>
                <option value="es">Español</option>
                {/* Chosen in the WhatsApp chat; the website itself has English and Spanish. */}
                {account?.preferredLanguage === 'pap' && <option value="pap">Papiamento</option>}
              </select>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <button type="submit" disabled={saving} className={`${BTN_PRIMARY} sm:w-auto sm:min-w-[11rem]`}>
                {saving ? <Loader2 className="h-5 w-5 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : t('cs.profile.save')}
              </button>
              <p aria-live="polite" className="text-[15px]">
                {saved && <span className="inline-flex items-center gap-1.5 font-semibold text-hasi-aqua-ink"><CheckCircle2 className="h-4 w-4" aria-hidden="true" />{t('cs.profile.saved')}</span>}
                {saveError && <span className="text-[#A32D1E]">{t('cs.acct.waError')}</span>}
              </p>
            </div>
          </form>

          {/* ── WhatsApp ── */}
          <section aria-labelledby={`${id}-wa`} className={`${CARD} p-5`}>
            <h2 id={`${id}-wa`} className="text-[13px] font-bold uppercase tracking-[0.08em] text-[#3E546A]">WhatsApp</h2>
            {account?.whatsapp ? (
              <div className="mt-3 flex items-start gap-3">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-hasi-light-aqua text-hasi-aqua-ink"><CheckCircle2 className="h-5 w-5" aria-hidden="true" /></span>
                <div>
                  <p className="font-display text-lg font-semibold tabular-nums text-hasi-navy">{account.whatsapp}</p>
                  <p className={BODY}>{t('cs.profile.waOn')}</p>
                </div>
              </div>
            ) : connect ? (
              <div className="mt-3 space-y-3">
                <p className={BODY}>{t(connect.waLink ? 'cs.acct.waSendHint' : 'cs.acct.waCodeHint')}</p>
                {connect.waLink ? (
                  <a href={connect.waLink} target="_blank" rel="noopener noreferrer" className={BTN_PRIMARY}>
                    <MessageCircle className="h-5 w-5" aria-hidden="true" />{t('cs.acct.waOpen')}
                  </a>
                ) : (
                  <p className="select-all rounded-[12px] bg-hasi-sand px-3.5 py-3 font-mono text-base text-hasi-navy">Hasi: connect {connect.code}</p>
                )}
                <button type="button" onClick={handleCheckConnected} disabled={checking} className={`${BTN_QUIET} min-h-[52px] w-full`}>
                  {checking ? <Loader2 className="h-5 w-5 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : t('cs.profile.waSent')}
                </button>
                <p className="text-sm text-[#3E546A]">{t('cs.acct.waAfter')}</p>
              </div>
            ) : (
              <div className="mt-3 space-y-3">
                <p className={BODY}>{t('cs.acct.waConnectHint')}</p>
                <button type="button" onClick={handleConnectWhatsapp} disabled={connecting} className={BTN_PRIMARY}>
                  {connecting ? <Loader2 className="h-5 w-5 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <MessageCircle className="h-5 w-5" aria-hidden="true" />}
                  {t('cs.acct.waConnect')}
                </button>
                {connectError && <p role="alert" className="text-[15px] text-[#A32D1E]">{t('cs.acct.waError')}</p>}
              </div>
            )}
          </section>

          <div className="pt-1">
            <button type="button" onClick={handleLogout} className="inline-flex min-h-11 items-center gap-2 rounded-md px-1 text-[15px] font-semibold text-[#3E546A] hover:text-hasi-navy focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-hasi-turquoise">
              <LogOut className="h-4 w-4" aria-hidden="true" />{t('cs.acct.signOut')}
            </button>
          </div>
        </div>
      </main>
    </CustomerShell>
  );
}

import { useState, useEffect } from 'react';
import { Link, useLocation } from 'wouter';
import { useAuth } from '@/contexts/auth-context';
import { useI18n } from '@/contexts/i18n-context';
import {
  AlertCircle, ArrowRight, Building2, CheckCircle2, ChevronDown, ChevronRight, Home, Link2, Loader2, LogOut,
  MessageCircle, Plus, UserRound,
} from 'lucide-react';
import { format } from 'date-fns';
import { es as esLocale } from 'date-fns/locale';
import {
  BandLink, BODY, BTN_PRIMARY, BTN_QUIET, CARD, CustomerBand, CustomerShell, FIELD, MiniTrack, STEP_KEYS, STEP_OF, fill,
} from '@/components/customer/coast';

/**
 * The customer's account home (Coastline): their requests first, each with a plain headline and the
 * four-step line, then past requests, their addresses, and the way to add a request made earlier.
 * A WhatsApp customer lands here from the one-time link the Hasi bot sends.
 */

interface CustomerAccount {
  id: string; email: string | null; name: string; phone?: string; preferredLanguage: string; whatsapp?: string | null;
}
interface CustomerProperty {
  id: string; customerId: string; label: string; addressLine?: string; areaId?: string; type: string; notes?: string; createdAt: string;
}
interface CustomerRequest {
  id: string; requestNumber: string; title: string; status: string; categoryId: string; propertyId?: string; statusToken: string; createdAt: string;
}

const PROPERTY_TYPE_ICONS: Record<string, typeof Home> = {
  home: Home, apartment: Building2, vacation_rental: Building2, commercial: Building2,
};
const CLOSED = ['completed', 'cancelled'];
/** Statuses where the next step is the customer's: what the card asks them to do. */
const YOUR_TURN: Record<string, string> = {
  options_available: 'cs.home.turn.choose',
  completion_pending: 'cs.home.turn.confirm',
  completion_awaiting_confirmation: 'cs.home.turn.confirm',
};
const PAST_SHOWN = 5;
const FOCUS = 'focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-hasi-turquoise';

export default function AccountDashboardPage() {
  const { token, logout } = useAuth();
  const { t, lang } = useI18n();
  const [, setLocation] = useLocation();
  const [account, setAccount] = useState<CustomerAccount | null>(null);
  const [properties, setProperties] = useState<CustomerProperty[]>([]);
  const [requests, setRequests] = useState<CustomerRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [claimToken, setClaimToken] = useState('');
  const [claimLoading, setClaimLoading] = useState(false);
  const [claimError, setClaimError] = useState<string | null>(null);
  const [claimSuccess, setClaimSuccess] = useState(false);
  const [unreadMessages, setUnreadMessages] = useState(0);
  const [showAllPast, setShowAllPast] = useState(false);

  const authHeaders = { Authorization: `Bearer ${token}` };
  const dateLocale = lang === 'es' ? esLocale : undefined;

  useEffect(() => {
    if (!token) return;
    const json = (r: Response) => { if (!r.ok) throw new Error(String(r.status)); return r.json(); };
    Promise.all([
      fetch('/api/customer/me', { headers: authHeaders }).then(json),
      fetch('/api/customer/properties', { headers: authHeaders }).then(json),
      fetch('/api/customer/requests', { headers: authHeaders }).then(json),
      fetch('/api/customer/conversations/unread-count', { headers: authHeaders }).then(r => r.json()).catch(() => ({ unreadCount: 0 })),
    ]).then(([me, props, reqs, unread]) => {
      setAccount(me as CustomerAccount);
      setProperties(Array.isArray(props) ? props : []);
      setRequests(Array.isArray(reqs) ? reqs : []);
      setUnreadMessages((unread as { unreadCount?: number })?.unreadCount ?? 0);
    }).catch(() => setFailed(true)).finally(() => setLoading(false));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const handleLogout = () => { logout(); setLocation('/'); };

  const handleClaim = async () => {
    if (!claimToken.trim()) return;
    setClaimLoading(true); setClaimError(null); setClaimSuccess(false);
    try {
      const res = await fetch('/api/customer/requests/claim', {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ statusToken: claimToken.trim() }),
      });
      const json = await res.json() as { ok?: boolean; error?: string };
      // The server explains in English; other languages get the plain version.
      if (!res.ok) { setClaimError(lang === 'en' && json.error ? json.error : t('cs.home.claim.error')); return; }
      setClaimSuccess(true);
      setClaimToken('');
      const reqs = await fetch('/api/customer/requests', { headers: authHeaders }).then(r => r.json());
      setRequests(Array.isArray(reqs) ? reqs : []);
    } catch {
      setClaimError(t('cs.acct.connection'));
    } finally {
      setClaimLoading(false);
    }
  };

  const has = (k: string) => t(k) !== k;
  /** What is happening with a request, in plain words (no provider name in this list). */
  const headline = (status: string) => {
    const key = `cs.h.${status}`;
    if (has(`${key}.none`)) return t(`${key}.none`);
    if (has(key) && !t(key).includes('{provider}')) return t(key);
    return has(`status.${status}`) ? t(`status.${status}`) : t('cs.h.other');
  };
  const day = (iso: string) => format(new Date(iso), 'd MMM yyyy', { locale: dateLocale });

  // Requests that wait for the customer come first; the rest stay newest first.
  const activeRequests = requests.filter(r => !CLOSED.includes(r.status))
    .map((r, i) => ({ r, i })).sort((a, b) => Number(!!YOUR_TURN[b.r.status]) - Number(!!YOUR_TURN[a.r.status]) || a.i - b.i).map(x => x.r);
  const pastRequests = requests.filter(r => CLOSED.includes(r.status));
  const yourTurn = activeRequests.filter(r => YOUR_TURN[r.status]).length;
  const firstName = account?.name?.trim().split(/\s+/)[0];
  const summary = yourTurn > 0
    ? fill(t(yourTurn === 1 ? 'cs.home.sum.turn1' : 'cs.home.sum.turnN'), { n: yourTurn })
    : activeRequests.length > 0
      ? fill(t(activeRequests.length === 1 ? 'cs.home.sum.open1' : 'cs.home.sum.openN'), { n: activeRequests.length })
      : t('cs.home.sum.none');

  if (loading) {
    return (
      <CustomerShell title={t('cs.home.pageTitle')}>
        <main className="flex flex-1 items-center justify-center" aria-busy="true">
          <div className="flex items-center gap-3 text-[#3E546A]">
            <Loader2 className="h-5 w-5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
            <span>{t('common.loading')}</span>
          </div>
        </main>
      </CustomerShell>
    );
  }

  if (failed) {
    return (
      <CustomerShell title={t('cs.home.pageTitle')}>
        <main className="flex flex-1 items-center justify-center px-4 py-16">
          <div role="alert" className={`${CARD} w-full max-w-sm p-6 text-center`}>
            <AlertCircle className="mx-auto mb-3 h-10 w-10 text-hasi-amber-ink" aria-hidden="true" />
            <p className="font-display text-lg font-semibold text-hasi-navy">{t('cs.home.loadError')}</p>
            <button type="button" onClick={() => window.location.reload()} className={`${BTN_PRIMARY} mt-5`}>{t('cs.home.reload')}</button>
          </div>
        </main>
      </CustomerShell>
    );
  }

  return (
    <CustomerShell title={t('cs.home.pageTitle')}>
      <main className="flex-1">
        <CustomerBand
          eyebrow={account?.whatsapp ?? account?.email ?? undefined}
          title={firstName ? fill(t('cs.home.hi'), { name: firstName }) : t('cs.home.title')}
        >
          <p className="mt-2 text-[15px] text-white/75">{summary}</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <BandLink href="/account/messages">
              <MessageCircle className="h-[18px] w-[18px]" aria-hidden="true" />{t('cs.home.messages')}
              {unreadMessages > 0 && (
                <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-hasi-warm-yellow px-1.5 text-xs font-bold text-hasi-navy">
                  <span className="sr-only">{t('cs.home.unread')} </span>{unreadMessages > 99 ? '99+' : unreadMessages}
                </span>
              )}
            </BandLink>
            <BandLink href="/account/profile">
              <UserRound className="h-[18px] w-[18px]" aria-hidden="true" />{t('cs.home.profile')}
            </BandLink>
          </div>
        </CustomerBand>

        <div className="relative mx-auto -mt-8 max-w-2xl space-y-4 px-4 pb-14 sm:px-6">
          {/* ── Open requests ── */}
          <section aria-labelledby="open-h" className="space-y-3">
            <h2 id="open-h" className="sr-only">{t('cs.home.open')}</h2>
            {activeRequests.length === 0 ? (
              <div className={`${CARD} p-6 text-center`}>
                <p className="font-display text-lg font-semibold text-hasi-navy">{t('cs.home.empty')}</p>
                <p className={`mt-1 ${BODY}`}>{t('cs.home.emptyHint')}</p>
                <Link href="/request" className={`${BTN_PRIMARY} mt-5`}>
                  <Plus className="h-5 w-5" aria-hidden="true" />{t('cs.home.new')}
                </Link>
              </div>
            ) : (
              <>
                <ul className="space-y-3">
                  {activeRequests.map(req => {
                    const step = STEP_OF[req.status];
                    const turnKey = YOUR_TURN[req.status];
                    return (
                      <li key={req.id}>
                        <Link href={`/status/${req.statusToken}`} className={`${CARD} group block p-5 transition-[box-shadow] duration-150 hover:shadow-[0_1px_0_var(--hasi-line),0_10px_24px_rgba(6,43,79,0.12)] ${FOCUS}`}>
                          <div className="flex items-start gap-3">
                            <div className="min-w-0 flex-1">
                              {turnKey && (
                                <p className="mb-1.5 inline-flex items-center rounded-full bg-hasi-amber-wash px-2.5 py-0.5 text-[13px] font-bold text-hasi-amber-ink">{t('cs.home.turn')}</p>
                              )}
                              <p className="font-display text-lg font-semibold leading-snug text-hasi-navy">{headline(req.status)}</p>
                              <p className={`mt-0.5 line-clamp-2 break-words ${BODY}`}>{req.title}</p>
                            </div>
                            <ChevronRight className="mt-1 h-5 w-5 shrink-0 text-[#7A8B9B] transition-transform duration-150 group-hover:translate-x-0.5 motion-reduce:transition-none" aria-hidden="true" />
                          </div>
                          {step && (
                            <div className="mt-3">
                              <MiniTrack at={step.at} done={!!step.done} label={fill(t('cs.home.step'), { n: Math.min(step.at + 1, 4), step: t(STEP_KEYS[step.at]) })} />
                            </div>
                          )}
                          <p className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm text-[#3E546A]">
                            <span className="tabular-nums">{req.requestNumber} · {day(req.createdAt)}</span>
                            {turnKey && <span className="inline-flex items-center gap-1 font-semibold text-hasi-navy">{t(turnKey)}<ArrowRight className="h-4 w-4" aria-hidden="true" /></span>}
                          </p>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
                <Link href="/request" className={`${BTN_QUIET} w-full min-h-[52px] bg-white shadow-[0_1px_0_var(--hasi-line)] hover:bg-hasi-off-white`}>
                  <Plus className="h-5 w-5" aria-hidden="true" />{t('cs.home.new')}
                </Link>
              </>
            )}
          </section>

          {/* ── Finished and cancelled ── */}
          {pastRequests.length > 0 && (
            <section aria-labelledby="past-h" className={CARD}>
              <h2 id="past-h" className="px-5 pt-4 text-[13px] font-bold uppercase tracking-[0.08em] text-[#3E546A]">{t('cs.home.past')}</h2>
              <ul className="mt-1 divide-y divide-hasi-line">
                {(showAllPast ? pastRequests : pastRequests.slice(0, PAST_SHOWN)).map(req => (
                  <li key={req.id}>
                    <Link href={`/status/${req.statusToken}`} className={`flex min-h-[60px] items-center gap-3 px-5 py-2.5 hover:bg-hasi-off-white ${FOCUS} focus-visible:-outline-offset-[3px]`}>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold text-hasi-navy">{req.title}</span>
                        <span className="block text-sm tabular-nums text-[#3E546A]">{req.requestNumber} · {t(req.status === 'cancelled' ? 'cs.home.cancelled' : 'cs.home.done')} · {day(req.createdAt)}</span>
                      </span>
                      <ChevronRight className="h-5 w-5 shrink-0 text-[#7A8B9B]" aria-hidden="true" />
                    </Link>
                  </li>
                ))}
              </ul>
              {pastRequests.length > PAST_SHOWN && !showAllPast && (
                <button type="button" onClick={() => setShowAllPast(true)} className={`min-h-11 w-full rounded-b-[22px] rounded-bl-[6px] border-t border-hasi-line px-5 text-left text-[15px] font-semibold text-hasi-aqua-ink hover:bg-hasi-off-white ${FOCUS} focus-visible:-outline-offset-[3px]`}>
                  {fill(t('cs.home.showAll'), { n: pastRequests.length })}
                </button>
              )}
              {(pastRequests.length <= PAST_SHOWN || showAllPast) && <div className="h-2" />}
            </section>
          )}

          {/* ── Addresses (optional; mostly for people with more than one place) ── */}
          <section aria-labelledby="props-h" className={CARD}>
            <h2 id="props-h" className="px-5 pt-4 text-[13px] font-bold uppercase tracking-[0.08em] text-[#3E546A]">{t('cs.home.props')}</h2>
            <ul className="mt-1 divide-y divide-hasi-line">
              {properties.slice(0, 4).map(prop => {
                const Icon = PROPERTY_TYPE_ICONS[prop.type] ?? Home;
                const n = requests.filter(r => r.propertyId === prop.id).length;
                return (
                  <li key={prop.id}>
                    <Link href={`/account/properties/${prop.id}`} className={`flex min-h-[60px] items-center gap-3 px-5 py-2.5 hover:bg-hasi-off-white ${FOCUS} focus-visible:-outline-offset-[3px]`}>
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-hasi-light-aqua text-hasi-aqua-ink"><Icon className="h-5 w-5" aria-hidden="true" /></span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold text-hasi-navy">{prop.label}</span>
                        <span className="block truncate text-sm text-[#3E546A]">
                          {[prop.addressLine, fill(t(n === 1 ? 'cs.home.reqs1' : 'cs.home.reqsN'), { n })].filter(Boolean).join(' · ')}
                        </span>
                      </span>
                      <ChevronRight className="h-5 w-5 shrink-0 text-[#7A8B9B]" aria-hidden="true" />
                    </Link>
                  </li>
                );
              })}
              <li>
                <Link href="/account/properties" className={`flex min-h-[60px] items-center gap-3 rounded-b-[22px] rounded-bl-[6px] px-5 py-2.5 hover:bg-hasi-off-white ${FOCUS} focus-visible:-outline-offset-[3px]`}>
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-hasi-sand text-hasi-navy">
                    {properties.length > 4 ? <Building2 className="h-5 w-5" aria-hidden="true" /> : <Plus className="h-5 w-5" aria-hidden="true" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold text-hasi-navy">
                      {properties.length > 4 ? fill(t('cs.home.propsAll'), { n: properties.length }) : t('cs.home.propAdd')}
                    </span>
                    {properties.length === 0 && <span className="block text-sm text-[#3E546A]">{t('cs.home.propHint')}</span>}
                  </span>
                  <ChevronRight className="h-5 w-5 shrink-0 text-[#7A8B9B]" aria-hidden="true" />
                </Link>
              </li>
            </ul>
          </section>

          {/* ── A request made before the account existed ── */}
          <details className={`${CARD} group`}>
            <summary className="flex min-h-[56px] cursor-pointer list-none items-center gap-3 px-5 py-3 focus-visible:outline-[3px] focus-visible:-outline-offset-[3px] focus-visible:outline-hasi-turquoise [&::-webkit-details-marker]:hidden">
              <Link2 className="h-5 w-5 shrink-0 text-[#3E546A]" aria-hidden="true" />
              <span className="flex-1 font-semibold text-hasi-navy">{t('cs.home.claim')}</span>
              <ChevronDown className="h-5 w-5 shrink-0 text-[#3E546A] transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none" aria-hidden="true" />
            </summary>
            <div className="space-y-3 border-t border-hasi-line px-5 py-4">
              <label htmlFor="claim" className={BODY}>{t('cs.home.claim.hint')}</label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  id="claim"
                  value={claimToken}
                  onChange={e => { setClaimToken(e.target.value); setClaimError(null); setClaimSuccess(false); }}
                  placeholder="https://hasiaruba.com/status/…"
                  className={FIELD}
                  autoComplete="off"
                />
                <button type="button" onClick={handleClaim} disabled={claimLoading || !claimToken.trim()} className={`${BTN_PRIMARY} min-h-12 sm:w-auto sm:shrink-0`}>
                  {claimLoading ? <Loader2 className="h-5 w-5 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : t('cs.home.claim.add')}
                </button>
              </div>
              <div aria-live="polite">
                {claimError && (
                  <p className="flex items-start gap-2 text-[15px] text-[#A32D1E]"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{claimError}</p>
                )}
                {claimSuccess && (
                  <p className="flex items-start gap-2 text-[15px] text-hasi-aqua-ink"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{t('cs.home.claim.ok')}</p>
                )}
              </div>
            </div>
          </details>

          <div className="pt-1">
            <button type="button" onClick={handleLogout} className={`inline-flex min-h-11 items-center gap-2 rounded-md px-1 text-[15px] font-semibold text-[#3E546A] hover:text-hasi-navy ${FOCUS}`}>
              <LogOut className="h-4 w-4" aria-hidden="true" />{t('cs.acct.signOut')}
            </button>
          </div>
        </div>
      </main>
    </CustomerShell>
  );
}

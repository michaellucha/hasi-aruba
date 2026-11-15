import { useState, type ReactNode } from 'react';
import { useParams, Link } from 'wouter';
import { useI18n } from '@/contexts/i18n-context';
import { useAuth } from '@/contexts/auth-context';
import { PageHead } from '@/components/PageHead';
import { useGetRequestStatus, useConfirmAppointment, useRequestAppointmentChange } from '@workspace/api-client-react';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { CustomerPushCard } from '@/components/customer-push-card';
import {
  AlertCircle, ArrowRight, CalendarCheck, CalendarClock, Check, ChevronDown, Clock, Loader2, MessageCircle, UserRound,
} from 'lucide-react';
import { format } from 'date-fns';
import { es as esLocale } from 'date-fns/locale';
import { useMarketplaceConversation } from '@/lib/chat-hooks';
import { ChatHeader, ChatView } from '@/components/chat';
import type { Conversation } from '@/components/chat/types';

/**
 * The customer's link (Coastline): one headline that says where the request stands, a four-step
 * progress line, the one next step, then the provider, updates and history.
 * Data and actions are the existing ones (status, appointment confirm/change, chat, comparison).
 */

// ── Status → the four steps a customer cares about ──────────────────────────
// 0 Sent · 1 Prices · 2 Work · 3 Done. `done` = that step is finished too.
const STEP_OF: Record<string, { at: number; done?: boolean }> = {
  received: { at: 1 }, request_received: { at: 1 }, under_review: { at: 1 }, providers_contacted: { at: 1 },
  responses_received: { at: 1 }, looking_for_more_providers: { at: 1 }, options_available: { at: 1 },
  provider_selected: { at: 2 }, inspection_scheduled: { at: 2 }, inspection_completed: { at: 2 }, work_in_progress: { at: 2 },
  completion_pending: { at: 3 }, completion_awaiting_confirmation: { at: 3 },
  completed: { at: 3, done: true },
};
const STEP_KEYS = ['cs.track.sent', 'cs.track.prices', 'cs.track.work', 'cs.track.done'];

const fill = (s: string, vars: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));

const CARD = 'rounded-[22px_22px_22px_6px] bg-white shadow-[0_1px_0_var(--hasi-line),0_6px_18px_rgba(6,43,79,0.07)]';
const BTN_PRIMARY = 'inline-flex min-h-[52px] w-full items-center justify-center gap-2 rounded-[14px] bg-hasi-navy px-5 font-display text-base font-semibold text-white transition-[background-color] duration-150 hover:bg-hasi-deep-blue focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-hasi-turquoise disabled:opacity-60';
const BTN_QUIET = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-[14px] bg-hasi-sand px-4 text-[15px] font-semibold text-hasi-navy transition-[background-color] duration-150 hover:bg-[#EDE5D6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-hasi-turquoise disabled:opacity-60';

/** Progress on the navy band: finished steps turquoise with a check, the current one ringed in yellow. */
function ProgressTrack({ at, done, t }: { at: number; done: boolean; t: (k: string) => string }) {
  const label = fill(t('cs.track.label'), { n: Math.min(at + 1, 4), step: t(STEP_KEYS[at]) });
  return (
    <div className="mt-6" role="img" aria-label={label}>
      <div className="flex items-center">
        {STEP_KEYS.map((k, i) => {
          const finished = i < at || done;
          const current = i === at && !done;
          return (
            <div key={k} className={`flex items-center ${i < STEP_KEYS.length - 1 ? 'flex-1' : ''}`}>
              <span className={[
                'flex h-7 w-7 shrink-0 items-center justify-center rounded-full',
                finished ? 'bg-hasi-turquoise text-white' : current ? 'border-[3px] border-hasi-warm-yellow bg-hasi-navy' : 'bg-white/20',
              ].join(' ')}>
                {finished && <Check className="h-4 w-4" strokeWidth={3} aria-hidden="true" />}
              </span>
              {i < STEP_KEYS.length - 1 && <span className={`h-1 flex-1 ${i < at || done ? 'bg-hasi-turquoise' : 'bg-white/20'}`} />}
            </div>
          );
        })}
      </div>
      <div className="mt-2 flex justify-between text-[13px]" aria-hidden="true">
        {STEP_KEYS.map((k, i) => (
          <span key={k} className={i === at && !done ? 'font-bold text-hasi-warm-yellow' : i < at || done ? 'text-white' : 'text-white/55'}>{t(k)}</span>
        ))}
      </div>
    </div>
  );
}

// ── Visit (the customer confirms it or asks for another time) ───────────────
const APPT_TZ = 'America/Aruba';

interface AppointmentData {
  proposedAt: string;
  windowEndAt: string | null;
  confirmedAt: string | null;
  changeRequestedAt: string | null;
  notes: string | null;
  jobId: string;
  actionable: boolean;
}

function AppointmentCard({ token, appointment, lang, t }: { token: string; appointment: AppointmentData; lang: string; t: (k: string) => string }) {
  const confirm = useConfirmAppointment();
  const requestChange = useRequestAppointmentChange();
  const [showChangeForm, setShowChangeForm] = useState(false);
  const [changeMessage, setChangeMessage] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [changeRequested, setChangeRequested] = useState(false);

  const isConfirmed = !!appointment.confirmedAt || confirmed;
  const isChangeRequested = !isConfirmed && (!!appointment.changeRequestedAt || changeRequested);
  const loc = lang === 'es' ? 'es' : 'en-GB';
  const dateStr = new Date(appointment.proposedAt).toLocaleDateString(loc, { weekday: 'long', day: 'numeric', month: 'long', timeZone: APPT_TZ });
  const time = (iso: string) => new Date(iso).toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: APPT_TZ });
  const timeStr = `${time(appointment.proposedAt)}${appointment.windowEndAt ? ` – ${time(appointment.windowEndAt)}` : ''}`;

  const handleConfirm = () => confirm.mutate({ token }, { onSuccess: () => setConfirmed(true) });
  const handleRequestChange = () => requestChange.mutate({ token, data: { message: changeMessage || undefined } }, {
    onSuccess: () => { setChangeRequested(true); setShowChangeForm(false); },
  });

  if (isChangeRequested) {
    return (
      <section className={`${CARD} p-5`}>
        <div className="flex items-start gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-hasi-amber-wash text-hasi-amber-ink"><CalendarClock className="h-5 w-5" aria-hidden="true" /></span>
          <div>
            <p className="font-display text-lg font-semibold text-hasi-navy">{t('cs.visit.change')}</p>
            <p className="text-[15px] text-[#3E546A]">{t('cs.visit.changeHint')}</p>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className={`${CARD} p-5`}>
      <div className="flex items-start gap-3">
        <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${isConfirmed ? 'bg-hasi-light-aqua text-hasi-aqua-ink' : 'bg-hasi-amber-wash text-hasi-amber-ink'}`}>
          {isConfirmed ? <CalendarCheck className="h-5 w-5" aria-hidden="true" /> : <CalendarClock className="h-5 w-5" aria-hidden="true" />}
        </span>
        <div className="min-w-0">
          <p className={`text-[13px] font-bold uppercase tracking-[0.08em] ${isConfirmed ? 'text-hasi-aqua-ink' : 'text-hasi-amber-ink'}`}>{t(isConfirmed ? 'cs.visit.confirmed' : 'cs.visit.proposed')}</p>
          <p className="font-display text-xl font-bold leading-tight text-hasi-navy first-letter:uppercase">{dateStr}</p>
          <p className="text-base tabular-nums text-[#3E546A]">{timeStr}</p>
          {appointment.notes && <p className="mt-1.5 text-sm text-[#3E546A]">{appointment.notes}</p>}
        </div>
      </div>

      {!isConfirmed && appointment.actionable && (
        showChangeForm ? (
          <div className="mt-4 space-y-3">
            <label className="block text-sm font-semibold text-hasi-navy" htmlFor="visit-msg">{t('cs.visit.msg')}</label>
            <textarea
              id="visit-msg"
              value={changeMessage}
              onChange={e => setChangeMessage(e.target.value)}
              rows={2}
              placeholder={t('cs.visit.msgPlaceholder')}
              className="w-full resize-none rounded-[14px] border-2 border-hasi-line bg-white px-4 py-3 text-base text-hasi-navy outline-none transition-[border-color] duration-150 placeholder:text-muted-foreground focus:border-hasi-turquoise"
            />
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={handleRequestChange} disabled={requestChange.isPending} className={`${BTN_PRIMARY} sm:w-auto`}>
                {requestChange.isPending && <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />}{t('cs.visit.send')}
              </button>
              <button type="button" onClick={() => setShowChangeForm(false)} className={BTN_QUIET}>{t('cs.visit.cancel')}</button>
            </div>
          </div>
        ) : (
          <div className="mt-4 grid gap-2 sm:grid-cols-2">
            <button type="button" onClick={handleConfirm} disabled={confirm.isPending} className={BTN_PRIMARY}>
              {confirm.isPending ? <Loader2 className="h-5 w-5 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <CalendarCheck className="h-5 w-5" aria-hidden="true" />}
              {t('cs.visit.confirm')}
            </button>
            <button type="button" onClick={() => setShowChangeForm(true)} className={`${BTN_QUIET} min-h-[52px]`}>{t('cs.visit.other')}</button>
          </div>
        )
      )}
      {(confirm.isError || requestChange.isError) && <p role="alert" className="mt-3 text-sm text-red-700">{t('cs.visit.failed')}</p>}
    </section>
  );
}

// ── Page shell (public header and footer stay) ──────────────────────────────
function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-hasi-sand">
      <PageHead noIndex title="Request Status | Hasi Aruba" />
      <Header />
      {children}
      <Footer />
    </div>
  );
}

function LoadingState() {
  const { t } = useI18n();
  return (
    <Shell>
      <main className="flex flex-1 items-center justify-center" aria-busy="true">
        <div className="flex items-center gap-3 text-[#3E546A]">
          <Loader2 className="h-5 w-5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
          <span>{t('common.loading')}</span>
        </div>
      </main>
    </Shell>
  );
}

function ErrorState({ t }: { t: (k: string) => string }) {
  return (
    <Shell>
      <main className="flex flex-1 items-center justify-center px-4 py-16">
        <div className={`${CARD} w-full max-w-sm p-6 text-center`}>
          <AlertCircle className="mx-auto mb-3 h-10 w-10 text-hasi-amber-ink" aria-hidden="true" />
          <p className="font-display text-lg font-semibold text-hasi-navy">{t('status.invalid')}</p>
          <p className="mt-1 text-[15px] text-[#3E546A]">{t('status.invalidHint')}</p>
          <Link href="/find-request" className={`${BTN_PRIMARY} mt-5`}>{t('lostLink')}</Link>
        </div>
      </main>
    </Shell>
  );
}

// ── Main page ───────────────────────────────────────────────────────────────
export default function StatusPage() {
  const { token } = useParams<{ token: string }>();
  const { t, lang } = useI18n();
  const { token: authToken } = useAuth();
  const { data: status, isLoading, isError } = useGetRequestStatus(token!);
  const [activeTab, setActiveTab] = useState<'details' | 'messages'>('details');

  // Conversation discovery — requestId is returned by the status API
  const statusRequestId = status ? (status as unknown as Record<string, unknown>).requestId as string | undefined : undefined;
  const { data: conversationDiscovery } = useMarketplaceConversation(
    statusRequestId,
    token ? { 'x-guest-token': token } : undefined,
  );

  // Build conversation metadata from local context + discovery result
  const conversation: Conversation | null = conversationDiscovery
    ? {
        id: conversationDiscovery.conversationId,
        conversationStatus: conversationDiscovery.conversationStatus,
        jobTitle: status?.title ?? null,
        jobNumber: status?.requestNumber ?? null,
        jobStatus: status?.status ?? null,
        otherParticipant: {
          name: status?.selectedProviderName ?? 'Provider',
          role: 'provider',
          title: conversationDiscovery.providerTitle ?? undefined,
        },
        unreadCount: status?.unreadChatMessages ?? 0,
        providerLogoUrl: conversationDiscovery.providerLogoUrl ?? null,
      }
    : null;

  if (isLoading) return <LoadingState />;
  if (isError || !status) return <ErrorState t={t} />;

  const extra = status as unknown as {
    appointment?: AppointmentData | null; reviewingCount?: number; optionsCount?: number; confirmationToken?: string | null;
    whatsappLinked?: boolean; isUrgent?: boolean;
  };
  const statusCode = status.status ?? '';
  const isCancelled = statusCode === 'cancelled';
  const isIssue = statusCode === 'issue_reported';
  const step = STEP_OF[statusCode];
  const statusLabel = lang === 'es' && status.statusLabelEs ? status.statusLabelEs : status.statusLabel;
  const hasiWhatsapp = status.hasiWhatsapp ?? '+2975000000';
  // Links this request to the customer's WhatsApp ("Get updates on WhatsApp").
  const whatsappLink = status.whatsappLink || null;
  const provider = status.selectedProviderName ?? '';
  const dateLocale = lang === 'es' ? esLocale : undefined;

  // Headline: what is happening, in plain words (falls back to the status label).
  const headKey = `cs.h.${statusCode}`;
  const has = (k: string) => t(k) !== k;
  const headline = !has(headKey)
    ? statusLabel || t('cs.h.other')
    : t(headKey).includes('{provider}')
      ? (provider ? fill(t(headKey), { provider }) : t(`${headKey}.none`))
      : t(headKey);

  const lastEntry = status.statusHistory?.[status.statusHistory.length - 1];
  const lastUpdated = lastEntry?.createdAt ? format(new Date(lastEntry.createdAt), 'd MMM, HH:mm', { locale: dateLocale }) : null;

  // Next-step hint (existing wording per status)
  const hintKey = `status.hint.${statusCode}`;
  const nextHint = has(hintKey) ? t(hintKey) : has(`cs.hint.${statusCode}`) ? t(`cs.hint.${statusCode}`) : null;

  const reviewing = extra.reviewingCount ?? 0;
  const options = extra.optionsCount ?? 0;
  const canCompare = !!status.comparisonAvailable && !!status.comparisonToken;
  // Choosing is the next step only before a provider is chosen (not on a reported problem, where
  // the server sends the comparison link but no provider name).
  const mustChoose = canCompare && !provider && ['options_available', 'looking_for_more_providers'].includes(statusCode);
  const mustConfirmDone = (statusCode === 'completion_pending' || statusCode === 'completion_awaiting_confirmation') && !!extra.confirmationToken;
  // A visit that waits for the customer's answer is the next step; the general hint would only repeat it.
  const visitIsNext = !!extra.appointment && ['provider_selected', 'inspection_scheduled'].includes(statusCode);
  const unread = conversation?.unreadCount ?? 0;
  const open = !isCancelled && statusCode !== 'completed';

  const whatsappMsg = encodeURIComponent(`Hi Hasi Aruba, I have a question about request ${status.requestNumber}`);

  // Full-screen messages view
  if (activeTab === 'messages' && conversation) {
    return (
      <div className="flex min-h-screen flex-col bg-background">
        <PageHead noIndex title="Request Status | Hasi Aruba" />
        <Header />
        <div className="flex flex-1 flex-col overflow-hidden">
          <ChatHeader conversation={conversation} showBack onBack={() => setActiveTab('details')} />
          <div className="relative flex-1 overflow-hidden">
            <ChatView
              conversationId={conversationDiscovery!.conversationId}
              conversation={conversation!}
              currentSenderType="customer"
              guestToken={token ?? undefined}
            />
          </div>
        </div>
      </div>
    );
  }

  return (
    <Shell>
      <main className="flex-1">
        {/* ── Band: where the request stands ── */}
        <section className="relative bg-hasi-navy px-4 pb-16 pt-8 text-white sm:px-6 sm:pt-10">
          <div className="mx-auto max-w-2xl">
            <p className="text-[15px] font-medium text-[#9FD8D8]">
              {fill(t('cs.request'), { ref: status.requestNumber })}
              {extra.isUrgent ? <span className="ml-2 rounded-full bg-hasi-warm-yellow px-2 py-0.5 text-xs font-bold text-hasi-navy">{t('pw.urgent')}</span> : null}
            </p>
            <h1 className="mt-1 font-display text-[28px] font-bold leading-[1.15] text-balance sm:text-4xl">{headline}</h1>
            {(status.title || status.categoryName || status.areaName) && (
              <p className="mt-2 text-[15px] text-white/75 break-words">
                {[status.title, [status.categoryName, status.areaName].filter(Boolean).join(' · ')].filter(Boolean).join(' — ')}
              </p>
            )}
            {step && !isCancelled && !isIssue && <ProgressTrack at={step.at} done={!!step.done} t={t} />}
          </div>
          <svg aria-hidden="true" className="absolute inset-x-0 -bottom-px h-8 w-full text-hasi-sand" viewBox="0 0 360 34" preserveAspectRatio="none">
            <path d="M0 34 L0 18 C60 2 120 2 180 14 C240 26 300 28 360 10 L360 34 Z" fill="currentColor" />
          </svg>
        </section>

        <div className="relative mx-auto -mt-8 max-w-2xl space-y-4 px-4 pb-14 sm:px-6">
          {/* ── The one next step ── */}
          {mustChoose ? (
            <section className={`${CARD} p-5`}>
              <p className="text-[15px] text-[#3E546A]">
                {options > 1 ? fill(t('cs.act.compareHintN'), { n: options }) : options === 1 ? t('cs.act.compareHint1') : t('status.quotesReadyHint')}
              </p>
              <Link href={`/comparison/${status.comparisonToken}`} className={`${BTN_PRIMARY} mt-3`}>
                {t('cs.act.compare')}<ArrowRight className="h-5 w-5" aria-hidden="true" />
              </Link>
            </section>
          ) : mustConfirmDone ? (
            <section className={`${CARD} p-5`}>
              <p className="text-[15px] text-[#3E546A]">{t('cs.act.confirmDoneHint')}</p>
              <Link href={`/confirm/${extra.confirmationToken}`} className={`${BTN_PRIMARY} mt-3`}>
                {t('cs.act.confirmDone')}<ArrowRight className="h-5 w-5" aria-hidden="true" />
              </Link>
            </section>
          ) : visitIsNext ? null : (nextHint || isCancelled || isIssue) ? (
            <section className={`${CARD} p-5`}>
              {!isCancelled && <p className="text-[13px] font-bold uppercase tracking-[0.08em] text-hasi-amber-ink">{t('cs.next')}</p>}
              <p className="mt-1 text-base text-hasi-navy">{nextHint ?? statusLabel}</p>
              {open && !isIssue && reviewing > 0 && options === 0 && !canCompare && (
                <p className="mt-2 flex items-center gap-2 text-[15px] text-hasi-aqua-ink">
                  <span className="h-2 w-2 shrink-0 rounded-full bg-hasi-turquoise" aria-hidden="true" />
                  {reviewing === 1 ? t('cs.reviewing1') : fill(t('cs.reviewingN'), { n: reviewing })}
                </p>
              )}
            </section>
          ) : null}

          {/* ── Visit ── */}
          {extra.appointment && <AppointmentCard token={token!} appointment={extra.appointment} lang={lang} t={t} />}

          {/* ── Provider and messages ── */}
          {(provider || conversation || (canCompare && !mustChoose)) && (
            <section className={`${CARD} flex flex-wrap items-center gap-3 p-5`}>
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-hasi-light-aqua text-hasi-aqua-ink">
                {provider ? <UserRound className="h-5 w-5" aria-hidden="true" /> : <MessageCircle className="h-5 w-5" aria-hidden="true" />}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm text-[#3E546A]">{t(provider ? 'cs.provider' : 'cs.hasiChat')}</p>
                <p className="font-display text-lg font-semibold leading-tight text-hasi-navy break-words">{provider || t('cs.hasiTeam')}</p>
                {provider && !extra.appointment && statusCode === 'provider_selected' && <p className="mt-0.5 text-sm text-[#3E546A]">{t('status.providerContact')}</p>}
              </div>
              {conversation && (
                <button type="button" onClick={() => setActiveTab('messages')} className={`${BTN_QUIET} w-full sm:w-auto`}>
                  <MessageCircle className="h-4 w-4" aria-hidden="true" />{t('cs.message')}
                  {unread > 0 && <span className="rounded-full bg-hasi-warm-yellow px-2 py-0.5 text-xs font-bold text-hasi-navy">{fill(t('cs.unread'), { n: unread })}</span>}
                </button>
              )}
              {(canCompare && !mustChoose) || (conversation && authToken) ? (
                <p className="flex w-full flex-wrap gap-x-5 gap-y-1 border-t border-hasi-line pt-3 text-sm">
                  {canCompare && !mustChoose && <Link href={`/comparison/${status.comparisonToken}`} className="inline-flex min-h-11 items-center font-semibold text-hasi-aqua-ink hover:underline">{t('cs.act.allPrices')}</Link>}
                  {conversation && authToken && <Link href={`/account/messages/${conversation.id}`} className="inline-flex min-h-11 items-center font-semibold text-hasi-aqua-ink hover:underline">{t('cs.inbox')}</Link>}
                </p>
              ) : null}
            </section>
          )}

          {/* ── Get updates (WhatsApp link and notifications) ── */}
          {open && whatsappLink && (
            <section className={`${CARD} p-5`}>
              <div className="flex items-start gap-3">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-hasi-light-aqua text-hasi-aqua-ink"><MessageCircle className="h-5 w-5" aria-hidden="true" /></span>
                <p className="min-w-0 flex-1 text-[15px] text-[#3E546A]">{t('status.whatsapp.message')}</p>
              </div>
              <a href={whatsappLink} target="_blank" rel="noopener noreferrer" className={`${BTN_QUIET} mt-3 w-full min-h-[52px]`}>
                <MessageCircle className="h-5 w-5" aria-hidden="true" />{t('status.whatsapp.button')}
              </a>
            </section>
          )}
          {/* Already on WhatsApp: one quiet line instead of the offer (and no browser-notification card on top of it). */}
          {open && extra.whatsappLinked && (
            <p className="flex items-center gap-2 px-1 text-[15px] text-hasi-aqua-ink">
              <MessageCircle className="h-4 w-4 shrink-0" aria-hidden="true" />{t('cs.onWhatsapp')}
            </p>
          )}
          {/* Browser notifications stay on offer for a WhatsApp customer too: outside WhatsApp's 24-hour
              window an update needs a Meta-approved template, and those are not all live yet. */}
          {open && <CustomerPushCard token={token!} />}

          {/* ── History, folded away ── */}
          {status.statusHistory && status.statusHistory.length > 0 && (
            <details className={`${CARD} group`}>
              <summary className="flex min-h-[56px] cursor-pointer list-none items-center gap-3 px-5 py-3 focus-visible:outline-[3px] focus-visible:-outline-offset-[3px] focus-visible:outline-hasi-turquoise [&::-webkit-details-marker]:hidden">
                <Clock className="h-5 w-5 shrink-0 text-[#3E546A]" aria-hidden="true" />
                <span className="flex-1">
                  <span className="block font-semibold text-hasi-navy">{t('cs.history')}</span>
                  {lastUpdated && <span className="block text-sm text-[#3E546A]">{fill(t('cs.lastUpdate'), { date: lastUpdated })}</span>}
                </span>
                <ChevronDown className="h-5 w-5 shrink-0 text-[#3E546A] transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none" aria-hidden="true" />
              </summary>
              <ol className="space-y-3 border-t border-hasi-line px-5 py-4">
                {[...status.statusHistory].reverse().map((entry, index) => {
                  // Use the i18n label in Spanish when available; fall back to the API label
                  const key = `status.${entry.status}`;
                  const label = lang === 'es' ? (t(key) !== key ? t(key) : entry.statusLabel) : entry.statusLabel;
                  return (
                    <li key={index} className="flex items-baseline justify-between gap-4 text-[15px]">
                      <span className={index === 0 ? 'font-semibold text-hasi-navy' : 'text-[#3E546A]'}>{label}</span>
                      <time className="shrink-0 text-sm tabular-nums text-[#3E546A]" dateTime={String(entry.createdAt)}>{format(new Date(entry.createdAt), 'd MMM, HH:mm', { locale: dateLocale })}</time>
                    </li>
                  );
                })}
              </ol>
            </details>
          )}

          {/* ── Help ── */}
          <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-1 pt-2 text-sm">
            <a href={`https://wa.me/${hasiWhatsapp.replace(/\D/g, '')}?text=${whatsappMsg}`} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-2 font-semibold text-hasi-navy hover:underline">
              <MessageCircle className="h-4 w-4" aria-hidden="true" />{t('status.contactHasi')}
            </a>
            <span className="flex gap-5">
              <Link href="/find-request" className="inline-flex min-h-11 items-center text-[#3E546A] underline underline-offset-2 hover:text-hasi-navy">{t('lostLink')}</Link>
              <Link href="/my-requests" className="inline-flex min-h-11 items-center text-[#3E546A] underline underline-offset-2 hover:text-hasi-navy">{t('cs.myRequests')}</Link>
            </span>
          </div>
        </div>
      </main>
    </Shell>
  );
}

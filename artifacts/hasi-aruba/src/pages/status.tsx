import { useState } from 'react';
import { useParams, Link } from 'wouter';
import { useI18n } from '@/contexts/i18n-context';
import { useAuth } from '@/contexts/auth-context';
import { PageHead } from '@/components/PageHead';
import { useGetRequestStatus, useConfirmAppointment, useRequestAppointmentChange } from '@workspace/api-client-react';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { CustomerPushCard } from '@/components/customer-push-card';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  CheckCircle2,
  Circle,
  Clock,
  MessageCircle,
  ArrowRight,
  User,
  Loader2,
  AlertCircle,
  Calendar,
  CalendarCheck,
} from 'lucide-react';
import { format } from 'date-fns';
import { useMarketplaceConversation } from '@/lib/chat-hooks';
import { ChatHeader, ChatView } from '@/components/chat';
import type { Conversation } from '@/components/chat/types';

// ── Status → journey step mapping ──────────────────────────────────────────
// Collapsed 6-step visual journey (some internal states merge into one visible step)
const JOURNEY_STEPS = [
  {
    id: 'received',
    labelKey: 'status.step.received',
    statuses: ['received', 'request_received'],   // API sends 'received'
  },
  {
    id: 'review',
    labelKey: 'status.step.review',
    statuses: ['under_review'],
  },
  {
    id: 'quotes',
    labelKey: 'status.step.quotes',
    statuses: ['providers_contacted', 'responses_received', 'options_available', 'looking_for_more_providers'],
  },
  {
    id: 'selected',
    labelKey: 'status.step.selected',
    statuses: ['provider_selected', 'inspection_scheduled'],
  },
  {
    id: 'inprogress',
    labelKey: 'status.step.inprogress',
    statuses: ['work_in_progress', 'completion_pending'],  // API sends 'completion_pending'
  },
  {
    id: 'done',
    labelKey: 'status.step.completed',
    statuses: ['completed'],
  },
] as const;

function getJourneyStepIndex(statusCode: string): number {
  for (let i = 0; i < JOURNEY_STEPS.length; i++) {
    if ((JOURNEY_STEPS[i].statuses as readonly string[]).includes(statusCode)) return i;
  }
  return 0;
}

// ── Status badge color ──────────────────────────────────────────────────────
function StatusBadge({ label, statusCode }: { label: string; statusCode: string }) {
  const colorMap: Record<string, string> = {
    request_received: 'bg-blue-50 text-blue-700 border-blue-200',
    under_review: 'bg-amber-50 text-amber-700 border-amber-200',
    providers_contacted: 'bg-cyan-50 text-cyan-700 border-cyan-200',
    responses_received: 'bg-cyan-50 text-cyan-700 border-cyan-200',
    options_available: 'bg-primary/10 text-primary border-primary/20',
    provider_selected: 'bg-secondary/10 text-secondary border-secondary/20',
    inspection_scheduled: 'bg-amber-50 text-amber-700 border-amber-200',
    looking_for_more_providers: 'bg-cyan-50 text-cyan-700 border-cyan-200',
    work_in_progress: 'bg-cyan-50 text-cyan-700 border-cyan-200',
    completion_awaiting_confirmation: 'bg-amber-50 text-amber-700 border-amber-200',
    completed: 'bg-green-50 text-green-700 border-green-200',
    issue_reported: 'bg-red-50 text-red-700 border-red-200',
    cancelled: 'bg-muted text-muted-foreground border-border',
  };
  const cls = colorMap[statusCode] ?? 'bg-muted text-muted-foreground border-border';
  return (
    <span className={`inline-flex items-center px-3 py-1 rounded-full text-sm font-semibold border ${cls}`}>
      {label}
    </span>
  );
}

// ── "Get updates on WhatsApp" card ──────────────────────────────────────────
// Opens Hasi's WhatsApp with a prefilled link code; sending it links this request to
// that WhatsApp number. Same card shape as CustomerPushCard's offer card.
function WhatsAppUpdatesCard({ href, t }: { href: string; t: (key: string) => string }) {
  return (
    <div className="rounded-xl border bg-card p-5 mb-6 shadow-sm">
      <div className="flex items-start gap-3 mb-4">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-secondary/10 text-secondary">
          <MessageCircle className="h-4 w-4" />
        </div>
        <p className="flex-1 min-w-0 text-sm text-muted-foreground pt-2">{t('status.whatsapp.message')}</p>
      </div>
      <Button asChild className="gap-2 min-h-11 sm:min-h-9 w-full sm:w-auto">
        <a href={href} target="_blank" rel="noopener noreferrer">
          <MessageCircle className="h-4 w-4" />
          {t('status.whatsapp.button')}
        </a>
      </Button>
    </div>
  );
}

// ── Visual step timeline ────────────────────────────────────────────────────
function JourneyTimeline({
  activeIndex,
  isCancelled,
  t,
}: {
  activeIndex: number;
  isCancelled: boolean;
  t: (key: string) => string;
}) {
  if (isCancelled) return null;

  return (
    <div className="relative">
      {JOURNEY_STEPS.map((step, i) => {
        const isDone = i < activeIndex;
        const isActive = i === activeIndex;
        const isFuture = i > activeIndex;
        const isLast = i === JOURNEY_STEPS.length - 1;

        return (
          <div key={step.id} className="flex gap-4">
            {/* Icon column */}
            <div className="flex flex-col items-center">
              <div
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-all ${
                  isDone
                    ? 'bg-secondary text-secondary-foreground'
                    : isActive
                    ? 'border-2 border-secondary bg-secondary/10 text-secondary'
                    : 'bg-muted text-muted-foreground/40'
                }`}
              >
                {isDone ? (
                  <CheckCircle2 className="h-5 w-5" />
                ) : isActive ? (
                  <Circle className="h-4 w-4 fill-secondary" />
                ) : (
                  <Circle className="h-4 w-4" />
                )}
              </div>
              {!isLast && (
                <div
                  className={`w-0.5 flex-1 my-1 min-h-[24px] rounded-full transition-colors ${
                    isDone ? 'bg-secondary/40' : 'bg-border'
                  }`}
                />
              )}
            </div>

            {/* Label column */}
            <div className={`flex-1 pb-5 pt-0.5 ${isLast ? 'pb-0' : ''}`}>
              <p
                className={`text-sm font-semibold leading-tight ${
                  isActive
                    ? 'text-foreground'
                    : isDone
                    ? 'text-muted-foreground'
                    : 'text-muted-foreground/50'
                }`}
              >
                {t(step.labelKey)}
              </p>
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ── Aruba timezone helpers for status page ─────────────────────────────────
const APPT_TZ = 'America/Aruba';
function fmtApptDate(iso: string) {
  return new Date(iso).toLocaleDateString('en', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: APPT_TZ });
}
function fmtApptTime(iso: string) {
  return new Date(iso).toLocaleTimeString('en', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: APPT_TZ });
}

// ── Appointment card (customer confirm / request change) ───────────────────
interface AppointmentData {
  proposedAt: string;
  windowEndAt: string | null;
  confirmedAt: string | null;
  changeRequestedAt: string | null;
  notes: string | null;
  jobId: string;
  actionable: boolean;
}

function AppointmentCard({ token, appointment, lang }: { token: string; appointment: AppointmentData; lang: string }) {
  const confirm = useConfirmAppointment();
  const requestChange = useRequestAppointmentChange();
  const [showChangeForm, setShowChangeForm] = useState(false);
  const [changeMessage, setChangeMessage] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [changeRequested, setChangeRequested] = useState(false);

  const isConfirmed = !!appointment.confirmedAt || confirmed;
  const isChangeRequested = !!appointment.changeRequestedAt || changeRequested;

  const dateStr = fmtApptDate(appointment.proposedAt);
  const timeStr = fmtApptTime(appointment.proposedAt);
  const endStr = appointment.windowEndAt ? ` – ${fmtApptTime(appointment.windowEndAt)}` : '';

  const handleConfirm = () => {
    confirm.mutate({ token }, {
      onSuccess: () => setConfirmed(true),
    });
  };

  const handleRequestChange = () => {
    requestChange.mutate({ token, data: { message: changeMessage || undefined } }, {
      onSuccess: () => {
        setChangeRequested(true);
        setShowChangeForm(false);
      },
    });
  };

  if (isConfirmed) {
    return (
      <Card className="border-green-200 bg-green-50/50 mb-6">
        <CardContent className="p-5">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-green-100 text-green-600">
              <CalendarCheck className="h-5 w-5" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-xs text-green-700 font-semibold uppercase tracking-wide mb-1">
                {lang === 'es' ? 'Visita confirmada' : 'Visit confirmed'}
              </p>
              <p className="font-semibold text-lg leading-tight">{dateStr}</p>
              <p className="text-sm text-muted-foreground">{timeStr}{endStr}</p>
              {appointment.notes && (
                <p className="text-xs text-muted-foreground mt-1.5 italic">{appointment.notes}</p>
              )}
            </div>
          </div>
        </CardContent>
      </Card>
    );
  }

  if (isChangeRequested) {
    return (
      <Card className="border-amber-200 bg-amber-50/50 mb-6">
        <CardContent className="p-5">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-600">
              <Calendar className="h-5 w-5" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-xs text-amber-700 font-semibold uppercase tracking-wide mb-1">
                {lang === 'es' ? 'Cambio de horario solicitado' : 'Different time requested'}
              </p>
              <p className="text-sm text-amber-800">
                {lang === 'es'
                  ? 'Tu proveedor te contactará con una nueva fecha pronto.'
                  : 'Your provider will reach out with a new date shortly.'}
              </p>
            </div>
          </div>
        </CardContent>
      </Card>
    );
  }

  // Proposed — awaiting customer action (only show action buttons if job is still actionable)
  return (
    <Card className="border-2 border-primary/30 bg-primary/5 mb-6">
      <CardContent className="p-5 space-y-4">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
            <Calendar className="h-5 w-5" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-xs text-primary font-semibold uppercase tracking-wide mb-1">
              {lang === 'es' ? 'Visita propuesta' : 'Visit proposed'}
            </p>
            <p className="font-semibold text-lg leading-tight">{dateStr}</p>
            <p className="text-sm text-muted-foreground">{timeStr}{endStr}</p>
            {appointment.notes && (
              <p className="text-xs text-muted-foreground mt-1.5 italic">{appointment.notes}</p>
            )}
          </div>
        </div>

        {appointment.actionable && (
          showChangeForm ? (
            <div className="space-y-3">
              <div>
                <label className="text-xs font-medium text-muted-foreground block mb-1">
                  {lang === 'es' ? 'Mensaje (opcional)' : 'Message (optional)'}
                </label>
                <textarea
                  value={changeMessage}
                  onChange={e => setChangeMessage(e.target.value)}
                  rows={2}
                  placeholder={lang === 'es' ? 'ej. Tengo disponibilidad por las mañanas\u2026' : "e.g. I'm available mornings\u2026"}
                  className="w-full text-sm border rounded-md px-3 py-2 bg-background focus:outline-none focus:ring-1 focus:ring-primary resize-none"
                />
              </div>
              <div className="flex gap-2">
                <Button
                  onClick={handleRequestChange}
                  disabled={requestChange.isPending}
                  variant="outline"
                  size="sm"
                  className="gap-1.5"
                >
                  {requestChange.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {lang === 'es' ? 'Enviar solicitud' : 'Send request'}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setShowChangeForm(false)}>
                  {lang === 'es' ? 'Cancelar' : 'Cancel'}
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex gap-3 flex-wrap">
              <Button
                onClick={handleConfirm}
                disabled={confirm.isPending}
                className="gap-2"
              >
                {confirm.isPending
                  ? <Loader2 className="h-4 w-4 animate-spin" />
                  : <CalendarCheck className="h-4 w-4" />
                }
                {lang === 'es' ? 'Confirmar visita' : 'Confirm visit'}
              </Button>
              <Button
                variant="outline"
                onClick={() => setShowChangeForm(true)}
                className="gap-2"
              >
                {lang === 'es' ? 'Pedir otro horario' : 'Request a different time'}
              </Button>
            </div>
          )
        )}
      </CardContent>
    </Card>
  );
}

// ── Loading & error states ─────────────────────────────────────────────────
function LoadingState() {
  const { t } = useI18n();
  return (
    <div className="min-h-screen flex flex-col bg-background">
      <PageHead noIndex title="Request Status | Hasi Aruba" />
      <Header />
      <main className="flex-1 flex items-center justify-center">
        <div className="flex items-center gap-3 text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin" />
          <span>{t('common.loading')}</span>
        </div>
      </main>
      <Footer />
    </div>
  );
}

function ErrorState({ t }: { t: (k: string) => string }) {
  return (
    <div className="min-h-screen flex flex-col bg-background">
      <PageHead noIndex title="Request Status | Hasi Aruba" />
      <Header />
      <main className="flex-1 flex items-center justify-center px-4">
        <div className="max-w-sm w-full text-center">
          <AlertCircle className="h-12 w-12 text-muted-foreground/40 mx-auto mb-4" />
          <p className="font-semibold text-lg mb-2">{t('status.invalid')}</p>
          <p className="text-sm text-muted-foreground mb-6">{t('status.invalidHint')}</p>
          <Link href="/find-request">
            <Button variant="outline">{t('lostLink')}</Button>
          </Link>
        </div>
      </main>
      <Footer />
    </div>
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

  const statusCode = status.status ?? '';
  const isCancelled = statusCode === 'cancelled' || statusCode === 'issue_reported';
  const activeStepIndex = getJourneyStepIndex(statusCode);
  const statusLabel = lang === 'es' && status.statusLabelEs ? status.statusLabelEs : status.statusLabel;
  const hasiWhatsapp = status.hasiWhatsapp ?? '+2975000000';
  // Not in the generated client type yet; the API adds it on branch openbot/whatsapp-bot.
  const whatsappLink = (status as { whatsappLink?: string | null }).whatsappLink || null;

  // Last update from history
  const lastEntry = status.statusHistory?.[status.statusHistory.length - 1];
  const lastUpdated = lastEntry?.createdAt
    ? format(new Date(lastEntry.createdAt), 'MMM d, yyyy · h:mm a')
    : null;

  // Next-step hint
  const hintKey = `status.hint.${statusCode}`;
  const nextHint = t(hintKey) !== hintKey ? t(hintKey) : null;

  const whatsappMsg = encodeURIComponent(
    `Hi Hasi Aruba, I have a question about request ${status.requestNumber}`
  );

  // Full-screen messages view for mobile
  if (activeTab === 'messages' && conversation) {
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <PageHead noIndex title="Request Status | Hasi Aruba" />
        <Header />
        <div className="flex-1 flex flex-col overflow-hidden">
          <ChatHeader
            conversation={conversation}
            showBack
            onBack={() => setActiveTab('details')}
          />
          <div className="flex-1 relative overflow-hidden">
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
    <div className="min-h-screen flex flex-col bg-background">
      <PageHead noIndex title="Request Status | Hasi Aruba" />
      <Header />
      <main className="flex-1 py-10 sm:py-16">
        <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-2xl">

          {/* ── Tab navigation (only when conversation exists) ── */}
          {conversation && (
            <>
              <div className="flex gap-0 border rounded-xl overflow-hidden mb-3 bg-muted/40">
                <button
                  onClick={() => setActiveTab('details')}
                  className={`flex-1 py-2.5 text-sm font-medium transition-colors ${
                    activeTab === 'details'
                      ? 'bg-background text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {t('chat.tab.details')}
                </button>
                <button
                  onClick={() => setActiveTab('messages')}
                  className={`flex-1 py-2.5 text-sm font-medium flex items-center justify-center gap-1.5 transition-colors ${
                    activeTab === 'messages'
                      ? 'bg-background text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  <MessageCircle className="h-3.5 w-3.5" />
                  {t('chat.tab.messages')}
                  {(conversation.unreadCount ?? 0) > 0 && (
                    <span className="flex h-4 w-4 items-center justify-center rounded-full bg-secondary text-[10px] font-bold text-secondary-foreground">
                      {conversation.unreadCount}
                    </span>
                  )}
                </button>
              </div>
              {/* For logged-in customers: shortcut to the full inbox */}
              {authToken && (
                <div className="flex justify-end mb-4">
                  <Link href={`/account/messages/${conversation.id}`}>
                    <span className="text-xs font-medium hover:underline flex items-center gap-1" style={{ color: '#10A6A6' }}>
                      <MessageCircle className="h-3 w-3" />
                      View in your messages inbox →
                    </span>
                  </Link>
                </div>
              )}
            </>
          )}

          {/* ── Page header ── */}
          <div className="mb-8">
            <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
              <div>
                <p className="text-sm text-muted-foreground mb-1">
                  {t('status.requestLabel')} <span className="font-mono font-semibold text-foreground">{status.requestNumber}</span>
                </p>
                {status.title && (
                  <h1 className="font-display text-2xl sm:text-3xl font-bold leading-tight">
                    {status.title}
                  </h1>
                )}
              </div>
              <StatusBadge label={statusLabel} statusCode={statusCode} />
            </div>

            {lastUpdated && (
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Clock className="h-3.5 w-3.5" />
                {t('status.lastUpdated')}: {lastUpdated}
              </div>
            )}

            {/* Category / area chips */}
            <div className="flex flex-wrap gap-2 mt-3">
              {status.categoryName && (
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-muted text-muted-foreground">
                  {status.categoryName}
                </span>
              )}
              {status.areaName && (
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-muted text-muted-foreground">
                  {status.areaName}
                </span>
              )}
            </div>
          </div>

          {/* ── Selected provider callout ── */}
          {status.selectedProviderName && (
            <Card className="border-2 border-secondary bg-secondary/5 mb-6">
              <CardContent className="p-5">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-secondary/20 text-secondary">
                    <User className="h-5 w-5" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs text-muted-foreground mb-0.5">
                      {t('status.providerSelected')}
                    </p>
                    <p className="font-semibold text-lg leading-tight">{status.selectedProviderName}</p>
                    <p className="text-sm text-muted-foreground mt-1">
                      {t('status.providerContact')}
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}

          {/* ── Appointment card ── */}
          {(status as any).appointment && (
            <AppointmentCard
              token={token!}
              appointment={(status as any).appointment}
              lang={lang}
            />
          )}

          {/* ── WhatsApp updates (links this request to the sender's WhatsApp) ── */}
          {whatsappLink && !isCancelled && statusCode !== 'completed' && (
            <WhatsAppUpdatesCard href={whatsappLink} t={t} />
          )}

          {/* ── Push notification onboarding card ── */}
          {!isCancelled && statusCode !== 'completed' && (
            <CustomerPushCard token={token!} />
          )}

          {/* ── Provider activity hint (reviewing count) ── */}
          {(() => {
            const rc = (status as any).reviewingCount as number | undefined;
            const oc = (status as any).optionsCount as number | undefined;
            if ((rc ?? 0) > 0 && (oc ?? 0) === 0 && !status.comparisonAvailable) {
              const msg = rc === 1
                ? t('status.reviewing.one')
                : `${rc} ${t('status.reviewing.many')}`;
              return (
                <div className="flex items-start gap-3 px-4 py-3 rounded-lg bg-cyan-50 border border-cyan-200 mb-6">
                  <Loader2 className="h-4 w-4 mt-0.5 text-cyan-600 shrink-0 animate-spin" />
                  <p className="text-sm text-cyan-800">{msg}</p>
                </div>
              );
            }
            return null;
          })()}

          {/* ── Compare quotes CTA (pre-selection) ── */}
          {status.comparisonAvailable && status.comparisonToken && !status.selectedProviderName && (
            <Card className="mb-6 border-2 border-primary/30 bg-primary/5">
              <CardContent className="p-5">
                <div className="flex items-center justify-between gap-4 flex-wrap">
                  <div>
                    <p className="font-semibold">
                      {t('status.quotesReady')}
                    </p>
                    <p className="text-sm text-muted-foreground mt-0.5">
                      {(() => {
                        const oc = (status as any).optionsCount as number | undefined;
                        if ((oc ?? 0) > 1) {
                          return oc === 1
                            ? t('status.options.one')
                            : `${oc} ${t('status.options.many')}`;
                        }
                        return t('status.quotesReadyHint');
                      })()}
                    </p>
                  </div>
                  <Link href={`/comparison/${status.comparisonToken}`}>
                    <Button className="gap-2 shrink-0">
                      {t('status.viewQuotes')}
                      <ArrowRight className="h-4 w-4" />
                    </Button>
                  </Link>
                </div>
              </CardContent>
            </Card>
          )}

          {/* ── View comparison (post-selection) ── */}
          {status.comparisonAvailable && status.comparisonToken && status.selectedProviderName && (
            <div className="mb-6">
              <Link href={`/comparison/${status.comparisonToken}`}>
                <Button variant="outline" size="sm" className="gap-1.5">
                  <User className="h-4 w-4" />
                  {t('status.viewQuotesAll')}
                </Button>
              </Link>
            </div>
          )}

          {/* ── Next step hint ── */}
          {nextHint && !isCancelled && (
            <div className="flex items-start gap-3 px-4 py-3 rounded-lg bg-muted/60 border mb-6">
              <ArrowRight className="h-4 w-4 mt-0.5 text-primary shrink-0" />
              <div>
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-0.5">
                  {t('status.nextStep')}
                </p>
                <p className="text-sm">{nextHint}</p>
              </div>
            </div>
          )}

          {/* ── Visual timeline ── */}
          <Card className="mb-6">
            <CardContent className="p-6">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-5">
                {t('status.timeline.title')}
              </p>
              <JourneyTimeline
                activeIndex={activeStepIndex}
                isCancelled={isCancelled}
                t={t}
              />
              {isCancelled && (
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <AlertCircle className="h-4 w-4 text-destructive shrink-0" />
                  {statusLabel}
                </div>
              )}
            </CardContent>
          </Card>

          {/* ── Status history (collapsed) ── */}
          {status.statusHistory && status.statusHistory.length > 0 && (
            <Card className="mb-6">
              <CardContent className="p-6">
                <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-4">
                  {t('status.history.title')}
                </p>
                <div className="space-y-3">
                  {[...status.statusHistory].reverse().map((entry, index) => {
                    // Use i18n label in Spanish when available; fall back to API English label
                    const historyLabel =
                      lang === 'es'
                        ? (t(`status.${entry.status}`) !== `status.${entry.status}`
                            ? t(`status.${entry.status}`)
                            : entry.statusLabel)
                        : entry.statusLabel;
                    return (
                      <div key={index} className="flex items-start gap-3">
                        <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-muted mt-0.5">
                          <Clock className="h-3.5 w-3.5 text-muted-foreground" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium leading-tight">{historyLabel}</p>
                          <p className="text-xs text-muted-foreground mt-0.5">
                            {format(new Date(entry.createdAt), 'MMM d, yyyy · h:mm a')}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </CardContent>
            </Card>
          )}

          {/* ── Footer actions ── */}
          <div className="flex flex-col sm:flex-row gap-3 items-start sm:items-center justify-between pt-2">
            <a
              href={`https://wa.me/${hasiWhatsapp.replace(/\D/g, '')}?text=${whatsappMsg}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              <Button variant="outline" className="gap-2">
                <MessageCircle className="h-4 w-4" />
                {t('status.contactHasi')}
              </Button>
            </a>

            <div className="flex flex-col gap-1 text-right">
              <Link href="/find-request" className="text-xs text-muted-foreground hover:text-foreground underline underline-offset-2">
                {t('lostLink')}
              </Link>
              <Link href="/my-requests" className="text-xs text-muted-foreground hover:text-foreground underline underline-offset-2">
                {lang === 'es' ? 'Mis Solicitudes' : 'My Requests'}
              </Link>
            </div>
          </div>

        </div>
      </main>
      <Footer />
    </div>
  );
}

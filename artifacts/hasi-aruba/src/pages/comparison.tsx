import React from 'react';
import { providerLabel, whenLabel } from '@/lib/customer-words';
import { useParams, Link } from 'wouter';
import { useI18n } from '@/contexts/i18n-context';
import { PageHead } from '@/components/PageHead';
import { useGetComparisonPage, useSelectProvider, useDeclineInspectionProvider, useRequestMoreProviders } from '@workspace/api-client-react';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { VerificationBadges } from '@/components/verification-badges';
import { Avatar, AvatarImage, AvatarFallback } from '@/components/ui/avatar';
import { ChatView } from '@/components/chat';
import type { Conversation } from '@/components/chat/types';
import {
  Star,
  CheckCircle2,
  X,
  AlertTriangle,
  Clock,
  CreditCard,
  MessageSquare,
  Shield,
  Loader2,
  UserX,
  Users,
  Search,
} from 'lucide-react';

interface LineItem {
  type: 'labour' | 'materials' | 'additional' | 'discount';
  description: string;
  qty: number;
  unitPrice: number;
  amountAwg: number;
}

interface ComparisonOption {
  responseId: string;
  providerId: string;
  providerName: string;
  providerLogoUrl?: string | null;
  badges: Record<string, boolean | null | undefined>;
  isNewProvider: boolean;
  averageRating: number | null;
  reviewCount: number;
  completedJobs: number;
  responseType: string;
  quoteTitle?: string | null;
  lineItems?: LineItem[];
  totalClientPrice?: number | null;
  inspectionType?: string | null;
  inspectionFee?: number | null;
  inspectionNotes?: string | null;
  whatsIncluded?: string | null;
  whatsExcluded?: string | null;
  warrantyInfo?: string | null;
  earliestAvailability?: string | null;
  estimatedDuration?: string | null;
  paymentTerms?: string | null;
  depositRequired?: number | null;
  quoteExpiresAt?: string | null;
  providerNotes?: string | null;
  estimateMinAwg?: number | null;
  estimateMaxAwg?: number | null;
  estimateNote?: string | null;
  estimateInspectionNeeded?: boolean;
  waitingForOfficialQuote?: boolean;
  // On-call specific fields
  onCallResponseType?: string | null;
  arrivalEstimateMinutes?: number | null;
  calloutFeeAwg?: number | null;
  hourlyRateAwg?: number | null;
  fixedQuoteAwg?: number | null;
  note?: string | null;
  isSelected?: boolean;
}

function LineItemsTable({
  items,
  total,
  t,
}: {
  items: LineItem[];
  total: number;
  t: (key: string) => string;
}) {
  if (!items || items.length === 0) return null;
  return (
    <div>
      <p className="text-sm font-semibold mb-2">{t('comparison.lineItems')}</p>
      <div className="border rounded-xl overflow-hidden text-sm">
        {items.map((item, i) => (
          <div
            key={i}
            className={`flex items-start justify-between gap-2 px-3 py-2.5 ${
              i < items.length - 1 ? 'border-b' : ''
            } ${item.type === 'discount' ? 'bg-green-50 text-green-800' : ''}`}
          >
            <div className="flex-1 min-w-0">
              <span className="font-medium">{item.description}</span>
              {item.qty !== 1 && (
                <span className="text-muted-foreground ml-1 text-xs">× {item.qty}</span>
              )}
            </div>
            <span
              className={`font-mono shrink-0 ${item.type === 'discount' ? 'text-green-700' : ''}`}
            >
              {item.amountAwg < 0 ? '−' : ''}AWG {Math.abs(item.amountAwg).toFixed(2)}
            </span>
          </div>
        ))}
        <div className="flex items-center justify-between px-3 py-2.5 bg-muted font-semibold">
          <span>{t('comparison.total')}</span>
          <span className="font-display text-lg">AWG {total.toFixed(2)}</span>
        </div>
      </div>
    </div>
  );
}

export default function ComparisonPage() {
  const { token } = useParams<{ token: string }>();
  const { t, lang } = useI18n();
  const { data: comparison, isLoading, isError } = useGetComparisonPage(token!);
  const selectProvider = useSelectProvider();
  const declineInspectionMutation = useDeclineInspectionProvider();
  const requestMoreMutation = useRequestMoreProviders();
  const [acceptingInspectionId, setAcceptingInspectionId] = React.useState<string | null>(null);
  const [inspectionError, setInspectionError] = React.useState<string | null>(null);
  const [actionError, setActionError] = React.useState<string | null>(null);
  const [moreProvidersRequested, setMoreProvidersRequested] = React.useState(false);
  const [showDeclineConfirm, setShowDeclineConfirm] = React.useState(false);
  const [quotationRequestedId, setQuotationRequestedId] = React.useState<string | null>(null);
  const [requestingQuotationId, setRequestingQuotationId] = React.useState<string | null>(null);
  const [chatOpen, setChatOpen] = React.useState(false);

  // Derived state about inspection / on-call
  const requestStatus = (comparison as any)?.requestStatus as string | undefined;
  const isInspectionState = requestStatus === 'inspection_scheduled';
  const isLookingForMore = requestStatus === 'looking_for_more_providers';
  const isOnCall = !!(comparison as any)?.isOnCall;

  const handleAcceptInspection = async (responseId: string) => {
    setAcceptingInspectionId(responseId);
    setInspectionError(null);
    try {
      const res = await fetch(`/api/requests/comparison/${token}/accept-inspection`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ responseId }),
      });
      if (res.ok) {
        window.location.reload();
        } else {
          const d = await res.json().catch(() => ({}));
          setInspectionError((d as any).error ?? 'Failed to accept inspection');
        }
      } catch {
        setInspectionError('Failed to accept inspection');
      } finally {
        setAcceptingInspectionId(null);
      }
    };

    if (isLoading) {
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <PageHead noIndex title="Compare Providers | Hasi Aruba" />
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

  // 404 / invalid token
  if (isError) {
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <PageHead noIndex title="Compare Providers | Hasi Aruba" />
        <Header />
        <main className="flex-1 flex items-center justify-center px-4">
          <div className="max-w-sm w-full text-center">
            <AlertTriangle className="h-12 w-12 text-muted-foreground/40 mx-auto mb-4" />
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

  // On-call: show a "waiting" screen when no responses yet (providers haven't replied)
  const hasOptions = comparison?.options && (comparison.options as unknown[]).length > 0;
  if (!comparison?.isPublished && !isOnCall) {
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <PageHead noIndex title="Compare Providers | Hasi Aruba" />
        <Header />
        <main className="flex-1 flex items-center justify-center px-4">
          <div className="max-w-sm w-full text-center">
            <Clock className="h-12 w-12 text-muted-foreground/40 mx-auto mb-4" />
            <p className="font-semibold text-lg mb-2">{t('comparison.notReady')}</p>
            {comparison?.requestNumber && (
              <p className="text-sm text-muted-foreground">
                {t('comparison.requestNumber')} {comparison.requestNumber}
              </p>
            )}
          </div>
        </main>
        <Footer />
      </div>
    );
  }
  if (!hasOptions && !isOnCall) {
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <PageHead noIndex title="Compare Providers | Hasi Aruba" />
        <Header />
        <main className="flex-1 flex items-center justify-center px-4">
          <div className="max-w-sm w-full text-center">
            <Clock className="h-12 w-12 text-muted-foreground/40 mx-auto mb-4" />
            <p className="font-semibold text-lg mb-2">{t('comparison.notReady')}</p>
            {comparison?.requestNumber && (
              <p className="text-sm text-muted-foreground">
                {t('comparison.requestNumber')} {comparison.requestNumber}
              </p>
            )}
          </div>
        </main>
        <Footer />
      </div>
    );
  }

  // Narrow type: all early-return guards above guarantee comparison is defined from here on
  if (!comparison) return null;

  const handleSelectProvider = (responseId: string) => {
    selectProvider.mutate(
      { token: token!, data: { responseId } },
      { onSuccess: () => { window.location.reload(); } }
    );
  };

  // "Provider A" and the provider's start day arrive in English or in the provider's language.
  const options = (comparison.options as ComparisonOption[]).map(o => ({
    ...o, providerName: providerLabel(lang, o.providerName), earliestAvailability: whenLabel(lang, o.earliestAvailability) || null,
  }));
  const interestedCount = Number((comparison as any).interestedCount ?? options.filter(o => o.responseType === 'interested').length);
  const officialQuoteCount = Number((comparison as any).officialQuoteCount ?? options.filter(o => o.responseType === 'quote').length);
  const customerConversationId = (comparison as any).customerConversationId as string | null | undefined;
  const customerConversation: Conversation | null = customerConversationId ? {
    id: customerConversationId,
    conversationStatus: 'active',
    jobTitle: comparison.title,
    jobNumber: comparison.requestNumber,
    jobStatus: requestStatus ?? null,
    otherParticipant: { name: 'HASI', role: 'provider' },
  } : null;
  const requestOfficialQuotation = async (responseId: string) => {
    setRequestingQuotationId(responseId);
    setActionError(null);
    try {
      const response = await fetch(`/api/requests/comparison/${token}/request-quotation`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ responseId }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error((body as any).error ?? 'Could not request an official quotation');
      }
      setQuotationRequestedId(responseId);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Could not request an official quotation');
    } finally {
      setRequestingQuotationId(null);
    }
  };
  // True once the inspection provider has submitted their final quote (inspection visit done)
  const inspectionHasFinalQuote = isInspectionState && !!comparison.selectedProviderId &&
    options.some(o => o.providerId === comparison.selectedProviderId && o.responseType === 'quote');

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <PageHead noIndex title="Compare Providers | Hasi Aruba" />
      <Header />
      <main className="flex-1 py-10 sm:py-16">
        <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-5xl">

          {/* Page header */}
          <div className="mb-6">
            <p className="text-sm text-muted-foreground mb-1">
              {t('comparison.requestNumber')} <span className="font-mono font-semibold text-foreground">{comparison.requestNumber}</span>
              {comparison.title && (
                <span className="text-muted-foreground"> — {comparison.title}</span>
              )}
            </p>
            <div className="flex flex-wrap items-center gap-3 mb-1">
              <h1 className="font-display text-3xl sm:text-4xl font-bold">
                {t('comparison.title')}
              </h1>
              {isOnCall && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-orange-100 px-3 py-1 text-sm font-semibold text-orange-700 border border-orange-200">
                  ⚡ {lang === 'es' ? 'Solicitud On-Call' : 'On-Call Request'}
                </span>
              )}
            </div>
            {!comparison.selectedProviderId && (
              <p className="text-muted-foreground">{t('comparison.subtitle')}</p>
            )}
            {!isOnCall && (
              <p className="mt-2 text-sm text-muted-foreground">
                {interestedCount} interested {interestedCount === 1 ? 'provider' : 'providers'} · {officialQuoteCount} official {officialQuoteCount === 1 ? 'quotation' : 'quotations'}
              </p>
            )}
          </div>

          {/* Inspection in progress banner */}
          {chatOpen && customerConversation && (
            <Card className="mb-8 overflow-hidden">
              <CardContent className="p-0">
                <div className="flex items-center justify-between border-b bg-muted/30 px-4 py-3">
                  <div>
                    <p className="font-semibold">Request chat</p>
                    <p className="text-xs text-muted-foreground">Message HASI about this request.</p>
                  </div>
                  <Button variant="ghost" size="sm" onClick={() => setChatOpen(false)}>Close</Button>
                </div>
                <div className="h-[480px]">
                  <ChatView
                    conversationId={customerConversationId!}
                    conversation={customerConversation}
                    currentSenderType="customer"
                    guestToken={token}
                  />
                </div>
              </CardContent>
            </Card>
          )}
          {isInspectionState && comparison.selectedProviderId && comparison.selectedProvider && (
            <Card className="border-2 border-amber-400 mb-8 bg-amber-50">
              <CardContent className="p-5">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-700">
                    <Search className="h-5 w-5" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold text-lg leading-tight text-amber-900">
                      {inspectionHasFinalQuote
                        ? t('comparison.inspectionComplete')
                        : t('comparison.inspectionInProgress')
                      } — {comparison.selectedProvider.providerName}
                    </p>
                    <p className="text-sm text-amber-800 mt-0.5">
                      {inspectionHasFinalQuote
                        ? t('comparison.inspectionInProgressBanner')
                        : t('comparison.inspectionProviderBanner')
                      }
                    </p>
                    {showDeclineConfirm ? (
                      <div className="mt-3 rounded-xl border border-amber-300 bg-white p-4">
                        <p className="text-sm text-amber-900 font-medium mb-3">
                          {t('comparison.declineConfirm')}
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <Button
                            variant="destructive"
                            size="sm"
                            className="gap-1.5"
                            disabled={declineInspectionMutation.isPending}
                            onClick={() => {
                              setActionError(null);
                              declineInspectionMutation.mutate({ token: token! }, {
                                onSuccess: () => window.location.reload(),
                                onError: () => {
                                  setShowDeclineConfirm(false);
                                  setActionError('Failed to decline provider. Please try again.');
                                },
                              });
                            }}
                          >
                            {declineInspectionMutation.isPending
                              ? <><Loader2 className="h-3.5 w-3.5 animate-spin" />Declining…</>
                              : <><UserX className="h-3.5 w-3.5" />{t('comparison.declineInspectionProvider')}</>
                            }
                          </Button>
                          <Button
                            variant="outline"
                            size="sm"
                            className="border-amber-300 text-amber-800 hover:bg-amber-100"
                            disabled={declineInspectionMutation.isPending}
                            onClick={() => setShowDeclineConfirm(false)}
                          >
                            {t('common.cancel')}
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <div className="mt-3">
                        <Button
                          variant="outline"
                          size="sm"
                          className="gap-1.5 border-amber-300 text-amber-800 hover:bg-amber-100"
                          onClick={() => setShowDeclineConfirm(true)}
                        >
                          <UserX className="h-3.5 w-3.5" />{t('comparison.declineInspectionProvider')}
                        </Button>
                      </div>
                    )}
                    {actionError && <p className="text-xs text-red-700 mt-2">{actionError}</p>}
                  </div>
                </div>
              </CardContent>
            </Card>
          )}

          {/* On-call: waiting for provider responses */}
          {isOnCall && !hasOptions && (
            <Card className="border-2 border-primary/30 mb-8 bg-primary/5">
              <CardContent className="p-5">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                    <Clock className="h-5 w-5" />
                  </div>
                  <div>
                    <p className="font-semibold text-lg leading-tight">
                      ⚡ {lang === 'es' ? 'Esperando respuestas' : 'Waiting for provider responses'}
                    </p>
                    <p className="text-sm text-muted-foreground mt-0.5">
                      {lang === 'es'
                        ? 'Los proveedores disponibles están siendo notificados. Esta página se actualizará automáticamente cuando alguien responda.'
                        : 'Available providers are being notified. This page will update automatically when someone responds.'}
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}

          {/* Looking for more providers banner — hidden while inspection is active */}
          {isLookingForMore && !isInspectionState && (
            <Card className="border-2 border-cyan-300 mb-8 bg-cyan-50">
              <CardContent className="p-5">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-cyan-100 text-cyan-700">
                    <Users className="h-5 w-5" />
                  </div>
                  <div>
                    <p className="font-semibold text-lg leading-tight text-cyan-900">
                      {t('comparison.lookingForMore')}
                    </p>
                    <p className="text-sm text-cyan-800 mt-0.5">
                      {t('comparison.moreProvidersInvited')}
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}

          {/* Selected provider banner (post-selection, non-inspection) */}
          {!isInspectionState && !isLookingForMore && comparison.selectedProviderId && comparison.selectedProvider && (
            <Card className="border-2 border-secondary mb-8 bg-secondary/5">
              <CardContent className="p-5">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-secondary/20 text-secondary">
                    <CheckCircle2 className="h-5 w-5" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold text-lg leading-tight">
                      {t('comparison.selected')} {comparison.selectedProvider.providerName}
                    </p>
                    <p className="text-sm text-muted-foreground mt-0.5">
                      {t('comparison.selectedContact')}
                    </p>
                    {/* On-call: show Hasi support number so customer can reach us immediately */}
                    {isOnCall && (
                      <div className="mt-3 flex flex-wrap gap-2">
                        <a
                          href="tel:5643480"
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-secondary text-secondary-foreground text-sm font-medium hover:bg-secondary/90 transition-colors"
                        >
                          <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z" />
                          </svg>
                          Call Hasi: 5643480
                        </a>
                        <a
                          href="https://wa.me/2975643480"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-green-600 text-white text-sm font-medium hover:bg-green-700 transition-colors"
                        >
                          <svg className="h-4 w-4" fill="currentColor" viewBox="0 0 24 24">
                            <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347z"/>
                            <path d="M11.999 0C5.373 0 0 5.373 0 12c0 2.117.554 4.104 1.523 5.827L.052 23.5l5.818-1.525A11.95 11.95 0 0012 24c6.627 0 12-5.373 12-12S18.626 0 11.999 0zm.001 21.818c-1.814 0-3.515-.49-4.984-1.342l-.358-.213-3.714.974.99-3.622-.234-.371A9.776 9.776 0 012.182 12c0-5.418 4.4-9.818 9.818-9.818 5.419 0 9.818 4.4 9.818 9.818 0 5.419-4.399 9.818-9.818 9.818z"/>
                          </svg>
                          WhatsApp Hasi
                        </a>
                      </div>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>
          )}

          {/* "Other options already received" heading — shown when inspection is active and there are options */}
          {isInspectionState && options.length > 0 && (
            <div className="flex items-center gap-3 mb-2">
              <div className="flex-1 h-px bg-border" />
              <p className="text-sm font-medium text-muted-foreground shrink-0">
                {t('comparison.otherOptionsReceived')}
              </p>
              <div className="flex-1 h-px bg-border" />
            </div>
          )}

          {/* Options grid — mobile: stacked; md: 2-col; lg: 3-col */}
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-5">
            {options.map((option) => {
              const initials = option.providerName
                .split(' ')
                .map((n) => n[0])
                .join('')
                .toUpperCase()
                .slice(0, 2);
              const isSelected = option.providerId === comparison.selectedProviderId;
              const hasQuote =
                option.responseType === 'quote' ||
                (option.totalClientPrice != null && option.totalClientPrice > 0);
              const hasInspection =
                option.responseType === 'inspection' || !!option.inspectionType;
              const isInterested = option.responseType === 'interested';

              return (
                <Card
                  key={option.responseId}
                  className={`flex flex-col transition-shadow ${
                    isSelected
                      ? 'border-2 border-secondary ring-2 ring-secondary/10'
                      : 'hover:shadow-md'
                  }`}
                >
                  <CardContent className="flex flex-col flex-1 p-5 gap-4">

                    {/* ── Provider header ── */}
                    <div className="flex items-start gap-3">
                      <Avatar className="h-14 w-14 shrink-0 rounded-xl">
                        {option.providerLogoUrl && (
                          <AvatarImage src={option.providerLogoUrl} className="rounded-xl" />
                        )}
                        <AvatarFallback className="bg-primary text-primary-foreground font-bold text-lg rounded-xl">
                          {initials}
                        </AvatarFallback>
                      </Avatar>
                      <div className="flex-1 min-w-0">
                        <p className="font-bold text-base leading-tight mb-1">{option.providerName}</p>
                        {/* Rating */}
                        <div className="flex items-center gap-1.5 text-sm mb-1">
                          {option.averageRating ? (
                            <>
                              <Star className="h-3.5 w-3.5 fill-accent text-accent" />
                              <span className="font-semibold">{option.averageRating.toFixed(1)}</span>
                              <span className="text-muted-foreground text-xs">
                                ({option.reviewCount} {t('comparison.reviews')})
                              </span>
                            </>
                          ) : option.isNewProvider ? (
                            <span className="text-xs px-2 py-0.5 rounded-full bg-muted text-muted-foreground">
                              {t('comparison.newProvider')}
                            </span>
                          ) : null}
                        </div>
                        {option.completedJobs > 0 && (
                          <p className="text-xs text-muted-foreground">
                            {option.completedJobs} {t('comparison.completedJobs')}
                          </p>
                        )}
                        <div className="mt-1.5">
                          <VerificationBadges badges={option.badges} size="sm" />
                        </div>
                      </div>
                      {isSelected && (
                        <div className="shrink-0">
                          <CheckCircle2 className="h-6 w-6 text-secondary" />
                        </div>
                      )}
                    </div>

                    {/* Quote title */}
                    {option.quoteTitle && (
                      <p className="font-semibold text-sm">{option.quoteTitle}</p>
                    )}
                    {isInterested && (
                      <div className="rounded-xl border border-blue-200 bg-blue-50 p-3">
                        <p className="text-xs font-semibold uppercase tracking-wide text-blue-700">Non-binding estimate</p>
                        <p className="mt-1 font-display text-2xl font-bold text-blue-950">
                          AWG {option.estimateMinAwg?.toFixed(2)} – {option.estimateMaxAwg?.toFixed(2)}
                        </p>
                        {option.estimateNote && (
                          <p className="mt-2 text-sm text-blue-900">“{option.estimateNote}”</p>
                        )}
                        {option.estimateInspectionNeeded && (
                          <p className="mt-2 flex items-center gap-1.5 text-xs font-medium text-amber-800">
                            <Search className="h-3.5 w-3.5" />Inspection needed before the final quotation
                          </p>
                        )}
                        <p className="mt-2 text-xs text-blue-800">Waiting for an official quotation — this estimate cannot be accepted.</p>
                      </div>
                    )}

                    {/* ── On-call response details ── */}
                    {option.responseType === 'on_call' && (
                      <div className="space-y-2">
                        <div className="flex items-center gap-1.5">
                          <Clock className="h-4 w-4 text-primary shrink-0" />
                          <span className="text-sm font-semibold text-primary">
                            {option.onCallResponseType === 'available_now'
                              ? (lang === 'es' ? 'Disponible ahora' : 'Available now')
                              : option.onCallResponseType === 'estimated_arrival'
                              ? (lang === 'es' ? 'Llegada estimada' : 'Estimated arrival')
                              : option.onCallResponseType === 'call_out_fee'
                              ? (lang === 'es' ? 'Tarifa de visita' : 'Call-out fee')
                              : option.onCallResponseType === 'hourly_rate'
                              ? (lang === 'es' ? 'Tarifa por hora' : 'Hourly rate')
                              : option.onCallResponseType === 'fixed_quote'
                              ? (lang === 'es' ? 'Precio fijo' : 'Fixed quote')
                              : option.onCallResponseType}
                          </span>
                        </div>
                        {option.arrivalEstimateMinutes != null && (
                          <p className="text-sm text-muted-foreground">
                            {lang === 'es' ? 'Llegada en aprox.' : 'Arrives in approx.'} <strong>{option.arrivalEstimateMinutes} min</strong>
                          </p>
                        )}
                        {option.calloutFeeAwg != null && (
                          <p className="text-sm text-muted-foreground">
                            {lang === 'es' ? 'Tarifa de visita:' : 'Call-out fee:'} <strong>AWG {(option.calloutFeeAwg / 100).toFixed(2)}</strong>
                          </p>
                        )}
                        {option.hourlyRateAwg != null && (
                          <p className="text-sm text-muted-foreground">
                            {lang === 'es' ? 'Tarifa/hora:' : 'Hourly rate:'} <strong>AWG {(option.hourlyRateAwg / 100).toFixed(2)}/hr</strong>
                          </p>
                        )}
                        {option.fixedQuoteAwg != null && (
                          <div>
                            <p className="text-xs text-muted-foreground mb-0.5">{lang === 'es' ? 'Precio fijo' : 'Fixed quote'}</p>
                            <p className="font-display text-4xl font-bold">AWG {(option.fixedQuoteAwg / 100).toFixed(2)}</p>
                          </div>
                        )}
                        {option.note && (
                          <div className="p-3 bg-muted rounded-xl">
                            <div className="flex items-center gap-1.5 text-xs font-semibold mb-1">
                              <MessageSquare className="h-3.5 w-3.5" />
                              {lang === 'es' ? 'Nota del proveedor' : 'Provider note'}
                            </div>
                            <p className="text-sm text-muted-foreground italic">"{option.note}"</p>
                          </div>
                        )}
                      </div>
                    )}

                    {/* ── Inspection banner ── */}
                    {hasInspection && (
                      <div className="flex items-start gap-2 p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-800">
                        <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0 text-amber-600" />
                        <div className="text-sm">
                          <p className="font-semibold mb-0.5">{t('comparison.inspectionRequired')}</p>
                          <p className="text-xs">{t('comparison.inspectionBanner')}</p>
                          {option.inspectionType && option.inspectionType !== 'free' && option.inspectionFee && (
                            <p className="mt-1 font-medium text-xs">
                              {t('comparison.inspectionFee')}: AWG {option.inspectionFee.toFixed(2)}
                            </p>
                          )}
                          {option.inspectionType === 'free' && (
                            <p className="mt-1 text-green-700 font-medium text-xs">
                              {t('comparison.inspectionFree')}
                            </p>
                          )}
                          {option.inspectionType === 'deducted' && (
                            <p className="mt-1 text-xs">{t('comparison.inspectionDeducted')}</p>
                          )}
                          {option.inspectionNotes && (
                            <p className="mt-1 text-xs italic">{option.inspectionNotes}</p>
                          )}
                        </div>
                      </div>
                    )}

                    {/* ── Price ── */}
                    {hasQuote && option.totalClientPrice != null && (
                      <div>
                        <p className="text-xs text-muted-foreground mb-0.5">{t('comparison.total')}</p>
                        <p className="font-display text-4xl font-bold">
                          AWG {option.totalClientPrice.toFixed(2)}
                        </p>
                      </div>
                    )}

                    {/* ── Line items ── */}
                    {hasQuote && option.totalClientPrice != null && option.lineItems && option.lineItems.length > 0 && (
                      <LineItemsTable items={option.lineItems} total={option.totalClientPrice} t={t} />
                    )}

                    {/* ── Included / excluded ── */}
                    {option.whatsIncluded && (
                      <div>
                        <div className="flex items-center gap-1.5 text-sm font-semibold mb-1">
                          <CheckCircle2 className="h-4 w-4 text-secondary shrink-0" />
                          {t('comparison.whatsIncluded')}
                        </div>
                        <p className="text-sm text-muted-foreground">{option.whatsIncluded}</p>
                      </div>
                    )}

                    {option.whatsExcluded && (
                      <div>
                        <div className="flex items-center gap-1.5 text-sm font-semibold mb-1">
                          <X className="h-4 w-4 text-muted-foreground shrink-0" />
                          {t('comparison.whatsExcluded')}
                        </div>
                        <p className="text-sm text-muted-foreground">{option.whatsExcluded}</p>
                      </div>
                    )}

                    {/* ── Warranty ── */}
                    {option.warrantyInfo && (
                      <div>
                        <div className="flex items-center gap-1.5 text-sm font-semibold mb-1">
                          <Shield className="h-4 w-4 text-muted-foreground shrink-0" />
                          {t('comparison.warranty')}
                        </div>
                        <p className="text-sm text-muted-foreground">{option.warrantyInfo}</p>
                      </div>
                    )}

                    {/* ── Availability ── */}
                    {option.earliestAvailability && (
                      <div className="flex items-start gap-2">
                        <Clock className="h-4 w-4 mt-0.5 text-muted-foreground shrink-0" />
                        <div>
                          <p className="text-xs font-semibold mb-0.5">{t('comparison.availability')}</p>
                          <p className="text-sm text-muted-foreground">{option.earliestAvailability}</p>
                        </div>
                      </div>
                    )}

                    {/* ── Duration ── */}
                    {option.estimatedDuration && (
                      <div>
                        <p className="text-xs font-semibold mb-0.5">{t('comparison.duration')}</p>
                        <p className="text-sm text-muted-foreground">{option.estimatedDuration}</p>
                      </div>
                    )}

                    {/* ── Payment terms ── */}
                    {option.paymentTerms && (
                      <div className="flex items-start gap-2">
                        <CreditCard className="h-4 w-4 mt-0.5 text-muted-foreground shrink-0" />
                        <div>
                          <p className="text-xs font-semibold mb-0.5">{t('comparison.paymentTerms')}</p>
                          <p className="text-sm text-muted-foreground">{option.paymentTerms}</p>
                          {option.depositRequired != null && option.depositRequired > 0 && (
                            <p className="text-sm mt-0.5">
                              {t('comparison.deposit')}: AWG {option.depositRequired.toFixed(2)}
                            </p>
                          )}
                        </div>
                      </div>
                    )}

                    {/* ── Provider notes ── */}
                    {option.providerNotes && (
                      <div className="p-3 bg-muted rounded-xl">
                        <div className="flex items-center gap-1.5 text-xs font-semibold mb-1">
                          <MessageSquare className="h-3.5 w-3.5" />
                          {t('comparison.providerNotes')}
                        </div>
                        <p className="text-sm text-muted-foreground italic">
                          "{option.providerNotes}"
                        </p>
                      </div>
                    )}

                    {/* ── Quote expiry ── */}
                    {option.quoteExpiresAt && (
                      <p className="text-xs text-muted-foreground">
                        {t('comparison.quoteExpires')}:{' '}
                        {new Date(option.quoteExpiresAt).toLocaleDateString()}
                      </p>
                    )}

                    {/* ── CTA ── */}
                    <div className="mt-auto pt-2">
                      {isInterested && !comparison.selectedProviderId && (
                        <div className="space-y-2">
                          <Button
                            className="w-full"
                            size="lg"
                            disabled={requestingQuotationId === option.responseId || quotationRequestedId === option.responseId}
                            onClick={() => void requestOfficialQuotation(option.responseId)}
                          >
                            {requestingQuotationId === option.responseId ? (
                              <><Loader2 className="h-4 w-4 animate-spin mr-2" />Requesting…</>
                            ) : quotationRequestedId === option.responseId ? (
                              <><CheckCircle2 className="h-4 w-4 mr-2" />Quotation requested</>
                            ) : 'Request official quotation'}
                          </Button>
                          {customerConversation && (
                            <Button variant="outline" className="w-full gap-2" onClick={() => setChatOpen(true)}>
                              <MessageSquare className="h-4 w-4" />Open request chat
                            </Button>
                          )}
                        </div>
                      )}
                      {/* Inspection in progress — inspection provider shows status badge */}
                      {!isInterested && isInspectionState && isSelected && (
                        <div className="flex items-center justify-center gap-2 text-amber-700 font-semibold py-2.5 rounded-xl bg-amber-50 border border-amber-200">
                          <Search className="h-5 w-5" />
                          {t('comparison.inspectionInProgress')}
                        </div>
                      )}
                      {/* Inspection in progress — other providers can still be accepted/selected */}
                      {!isInterested && isInspectionState && !isSelected && hasInspection && !hasQuote && (
                        <Button onClick={() => handleAcceptInspection(option.responseId)} disabled={acceptingInspectionId === option.responseId} className="w-full" size="lg">
                          {acceptingInspectionId === option.responseId ? <><Loader2 className="h-4 w-4 animate-spin mr-2" />Accepting…</> : 'Accept Inspection'}
                        </Button>
                      )}
                      {!isInterested && isInspectionState && !isSelected && (!hasInspection || hasQuote) && (
                        <Button onClick={() => handleSelectProvider(option.responseId)} disabled={selectProvider.isPending} className="w-full" size="lg">
                          {selectProvider.isPending ? <><Loader2 className="h-4 w-4 animate-spin mr-2" />{t('comparison.selecting')}</> : t('comparison.selectProvider')}
                        </Button>
                      )}
                      {/* Normal state (no inspection in progress) */}
                      {!isInterested && !isInspectionState && !comparison.selectedProviderId && !isSelected && hasInspection && !hasQuote && (
                        <Button onClick={() => handleAcceptInspection(option.responseId)} disabled={acceptingInspectionId === option.responseId} className="w-full" size="lg">
                          {acceptingInspectionId === option.responseId ? <><Loader2 className="h-4 w-4 animate-spin mr-2" />Accepting…</> : 'Accept Inspection'}
                        </Button>
                      )}
                      {!isInterested && !isInspectionState && !comparison.selectedProviderId && !isSelected && (!hasInspection || hasQuote) && (
                        <Button onClick={() => handleSelectProvider(option.responseId)} disabled={selectProvider.isPending} className="w-full" size="lg">
                          {selectProvider.isPending ? <><Loader2 className="h-4 w-4 animate-spin mr-2" />{t('comparison.selecting')}</> : t('comparison.selectProvider')}
                        </Button>
                      )}
                      {!isInspectionState && isSelected && (
                        <div className="flex items-center justify-center gap-2 text-secondary font-semibold py-2.5 rounded-xl bg-secondary/10">
                          <CheckCircle2 className="h-5 w-5" />
                          {hasInspection && !hasQuote ? 'Inspection accepted' : t('comparison.selected')}
                        </div>
                      )}
                      {inspectionError && (
                        <p className="text-xs text-destructive mt-2 text-center">{inspectionError}</p>
                      )}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>

          {/* Request more providers — hidden while inspection is active */}
          {!isLookingForMore && !isInspectionState && !['provider_selected', 'work_in_progress', 'completion_pending', 'completed'].includes(requestStatus ?? '') && (
            <div className="mt-10 text-center">
              {moreProvidersRequested ? (
                <div className="inline-flex items-center gap-2 text-sm text-cyan-700 bg-cyan-50 border border-cyan-200 rounded-lg px-4 py-2.5">
                  <Users className="h-4 w-4" />
                  {t('comparison.moreProvidersInvited')}
                </div>
              ) : (
                <>
                  <p className="text-sm text-muted-foreground mb-3">
                    {t('comparison.requestMoreProviders')} — more options may be available.
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    className="gap-2"
                    disabled={requestMoreMutation.isPending}
                    onClick={() => {
                      setActionError(null);
                      requestMoreMutation.mutate({ token: token! }, {
                        onSuccess: () => setMoreProvidersRequested(true),
                        onError: () => setActionError('Failed to request more providers. Please try again.'),
                      });
                    }}
                  >
                    {requestMoreMutation.isPending
                      ? <><Loader2 className="h-4 w-4 animate-spin" />Requesting…</>
                      : <><Users className="h-4 w-4" />{t('comparison.requestMoreProviders')}</>
                    }
                  </Button>
                  {actionError && <p className="text-xs text-destructive mt-2">{actionError}</p>}
                </>
              )}
            </div>
          )}
        </div>
      </main>
      <Footer />
    </div>
  );
}

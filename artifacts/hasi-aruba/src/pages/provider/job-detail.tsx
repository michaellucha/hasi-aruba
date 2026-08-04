import React, { useState } from 'react';
import { useParams, useLocation } from 'wouter';
import { ProviderLayout } from '@/components/provider-layout';
import { useGetMyJob, useMarkInspectionComplete } from '@workspace/api-client-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/contexts/i18n-context';
import { useAuth } from '@/contexts/auth-context';
import { useAutoPushPermission } from '@/hooks/use-auto-push-permission';
import {
  ArrowLeft, Briefcase, MapPin, Tag, DollarSign, Clock, Phone, Mail,
  CheckCircle2, AlertTriangle, Loader2, Search, User, FileText, Edit2, Eye, Lock,
  MessageCircle,
} from 'lucide-react';
import { format } from 'date-fns';
import { useMarketplaceConversation } from '@/lib/chat-hooks';
import { ChatHeader, ChatView } from '@/components/chat';
import type { Conversation } from '@/components/chat/types';

interface JobRequest {
  requestNumber?: string | null;
  title?: string | null;
  categoryId?: string | null;
  areaId?: string | null;
  categoryName?: string | null;
  areaName?: string | null;
  timingType?: string | null;
  customerName?: string | null;
  customerWhatsapp?: string | null;
  customerEmail?: string | null;
  // On-call protected fields (revealed after selection)
  contactPerson?: string | null;
  contactNumberOncall?: string | null;
  accessInstructionsOncall?: string | null;
  mapLinkOncall?: string | null;
}

interface Job {
  id: string;
  jobNumber: string;
  status: string;
  requestId?: string | null;
  finalPrice?: number | null;
  scheduledDate?: string | null;
  createdAt?: string;
  contactRevealedAt?: string | null;
  inspectionCompletedAt?: string | null;
  completionNotes?: string | null;
  inviteToken?: string | null;
  finalQuoteStatus?: string | null;
  finalQuoteTotalClientPrice?: number | null;
  finalQuoteEditable?: boolean;
  request?: JobRequest | null;
}

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  selected:              { label: 'Selected',            cls: 'bg-[#EAF9F7] text-secondary border-secondary/30' },
  inspection_scheduled:  { label: 'Inspection Scheduled', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  inspection_completed:  { label: 'Inspection Completed', cls: 'bg-blue-50 text-blue-700 border-blue-200' },
  in_progress:           { label: 'In Progress',          cls: 'bg-secondary/15 text-secondary border-secondary/30' },
  awaiting_confirmation: { label: 'Awaiting Confirmation',cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  completion_pending:    { label: 'Awaiting Confirmation',cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  completed:             { label: 'Completed',            cls: 'bg-green-50 text-green-700 border-green-200' },
  cancelled:             { label: 'Cancelled',            cls: 'bg-muted text-muted-foreground/70 border-border' },
};

function decodeJwtSub(token: string | null): string {
  if (!token) return '';
  try {
    return JSON.parse(atob(token.split('.')[1]))?.sub ?? '';
  } catch { return ''; }
}

export default function ProviderJobDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [, navigate] = useLocation();
  const { t } = useI18n();
  const { token } = useAuth();
  const { data: job, isLoading, isError, refetch } = useGetMyJob(id!);
  const markComplete = useMarkInspectionComplete();
  const [markSuccess, setMarkSuccess] = React.useState(false);
  const [activeTab, setActiveTab] = useState<'details' | 'messages'>('details');
  const authHeaders = token ? { Authorization: `Bearer ${token}` } : undefined;
  const { trigger: triggerPushPermission } = useAutoPushPermission();

  // Conversation discovery — uses job.requestId (FK to customer_requests)
  const typedJobForDiscovery = job as unknown as Job;
  const { data: conversationDiscovery } = useMarketplaceConversation(
    typedJobForDiscovery?.requestId ?? undefined,
    authHeaders,
  );

  // Build conversation metadata for display
  const conversation: Conversation | null = conversationDiscovery
    ? {
        id: conversationDiscovery.conversationId,
        conversationStatus: conversationDiscovery.conversationStatus,
        jobTitle: (typedJobForDiscovery?.request?.title as string | undefined) ?? null,
        jobNumber: typedJobForDiscovery?.jobNumber ?? null,
        jobStatus: typedJobForDiscovery?.status ?? null,
        otherParticipant: { name: 'Customer', role: 'customer' },
        unreadCount: 0,
      }
    : null;

  if (isLoading) {
    return (
      <ProviderLayout>
        <div className="flex items-center justify-center py-20 text-muted-foreground">
          <Loader2 className="h-5 w-5 animate-spin mr-2" />
          <span>{t('common.loading')}</span>
        </div>
      </ProviderLayout>
    );
  }

  if (isError || !job) {
    return (
      <ProviderLayout>
        <div className="flex flex-col items-center justify-center py-20 gap-4">
          <AlertTriangle className="h-10 w-10 text-muted-foreground/40" />
          <p className="text-muted-foreground">Job not found.</p>
          <Button variant="outline" onClick={() => navigate('/provider/jobs')}>
            <ArrowLeft className="h-4 w-4 mr-2" />{t('jobs.detail.back')}
          </Button>
        </div>
      </ProviderLayout>
    );
  }

  const typedJob = typedJobForDiscovery;
  const statusBadge = STATUS_BADGE[typedJob.status] ?? { label: typedJob.status, cls: 'bg-muted text-muted-foreground border-border' };
  const request = typedJob.request;

  const isInspectionScheduled = typedJob.status === 'inspection_scheduled';
  const isInspectionCompleted = typedJob.status === 'inspection_completed';

  const handleMarkComplete = () => {
    markComplete.mutate({ id: id! }, {
      onSuccess: () => {
        setMarkSuccess(true);
        refetch();
      },
    });
  };

  // Full-screen messages view
  if (activeTab === 'messages' && conversation) {
    return (
      <ProviderLayout>
        <div className="flex flex-col -mx-4 sm:-mx-6" style={{ height: 'calc(100vh - 64px)' }}>
          <ChatHeader
            conversation={conversation}
            showBack
            onBack={() => setActiveTab('details')}
          />
          <div className="flex-1 relative overflow-hidden">
            <ChatView
              conversationId={conversationDiscovery!.conversationId}
              conversation={conversation!}
              currentSenderType="provider"
              authHeaders={authHeaders}
            />
          </div>
        </div>
      </ProviderLayout>
    );
  }

  return (
    <ProviderLayout>
      <div className="space-y-6 max-w-xl">
        {/* Back button */}
        <button
          onClick={() => navigate('/provider/jobs')}
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
        >
          <ArrowLeft className="h-4 w-4" />
          {t('jobs.detail.back')}
        </button>

        {/* Tab navigation */}
        {conversation && (
          <div className="flex gap-0 border rounded-xl overflow-hidden bg-muted/40">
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
              onClick={() => { setActiveTab('messages'); void triggerPushPermission(); }}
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
        )}

        {/* Header */}
        <div>
          <div className="flex items-center gap-3 mb-1 flex-wrap">
            <span className="font-mono text-sm text-muted-foreground">{typedJob.jobNumber}</span>
            <span className={`text-xs font-semibold px-2 py-0.5 rounded-full border ${statusBadge.cls}`}>
              {statusBadge.label}
            </span>
          </div>
          {request?.title && (
            <h1 className="font-display text-xl sm:text-2xl font-bold">{request.title}</h1>
          )}
        </div>

        {/* Request info */}
        {request && (
          <Card>
            <CardContent className="p-5 space-y-3">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide flex items-center gap-1.5">
                <FileText className="h-3.5 w-3.5" />{t('jobs.detail.requestInfo')}
              </p>
              {request.requestNumber && (
                <p className="text-sm"><span className="text-muted-foreground">Request: </span>
                  <span className="font-mono font-semibold">{request.requestNumber}</span>
                </p>
              )}
              {(request.categoryName || request.areaName) && (
                <div className="flex flex-wrap gap-3 text-sm text-muted-foreground">
                  {request.categoryName && (
                    <span className="flex items-center gap-1.5">
                      <Tag className="h-3.5 w-3.5" />{request.categoryName}
                    </span>
                  )}
                  {request.areaName && (
                    <span className="flex items-center gap-1.5">
                      <MapPin className="h-3.5 w-3.5" />{request.areaName}
                    </span>
                  )}
                </div>
              )}
              {typedJob.finalPrice != null && (
                <p className="text-sm flex items-center gap-1.5">
                  <DollarSign className="h-3.5 w-3.5 text-muted-foreground" />
                  <span className="text-muted-foreground">Quoted price: </span>
                  <span className="font-semibold">AWG {typedJob.finalPrice.toFixed(2)}</span>
                </p>
              )}
              {typedJob.createdAt && (
                <p className="text-xs text-muted-foreground flex items-center gap-1.5">
                  <Clock className="h-3 w-3" />
                  {format(new Date(typedJob.createdAt), 'MMM d, yyyy')}
                </p>
              )}
            </CardContent>
          </Card>
        )}

        {/* Customer contact (revealed after inspection acceptance / on-call selection) */}
        {typedJob.contactRevealedAt && request && (request.customerWhatsapp || request.customerEmail || request.contactPerson || request.contactNumberOncall) && (
          <Card className="border-secondary/30 bg-secondary/5">
            <CardContent className="p-5 space-y-3">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide flex items-center gap-1.5">
                <User className="h-3.5 w-3.5" />{t('jobs.detail.customerContact')}
              </p>
              {request.customerName && (
                <p className="font-semibold">{request.customerName}</p>
              )}
              {request.customerWhatsapp && (
                <a
                  href={`https://wa.me/${request.customerWhatsapp.replace(/\D/g, '')}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-2 text-sm text-secondary hover:underline"
                >
                  <Phone className="h-4 w-4" />
                  {request.customerWhatsapp}
                </a>
              )}
              {request.customerEmail && (
                <a
                  href={`mailto:${request.customerEmail}`}
                  className="flex items-center gap-2 text-sm text-secondary hover:underline"
                >
                  <Mail className="h-4 w-4" />
                  {request.customerEmail}
                </a>
              )}

              {/* On-call protected fields */}
              {request.timingType === 'on_call' && (request.contactPerson || request.contactNumberOncall || request.accessInstructionsOncall || request.mapLinkOncall) && (
                <div className="pt-2 border-t border-secondary/20 space-y-2.5">
                  <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                    On-call details
                  </p>
                  {request.contactPerson && (
                    <p className="text-sm">
                      <span className="text-muted-foreground">On-site contact: </span>
                      <span className="font-semibold">{request.contactPerson}</span>
                    </p>
                  )}
                  {request.contactNumberOncall && (
                    <a
                      href={`tel:${request.contactNumberOncall.replace(/\s/g, '')}`}
                      className="flex items-center gap-2 text-sm text-secondary hover:underline"
                    >
                      <Phone className="h-4 w-4" />
                      {request.contactNumberOncall}
                    </a>
                  )}
                  {request.accessInstructionsOncall && (
                    <div>
                      <p className="text-xs text-muted-foreground mb-0.5">Access instructions</p>
                      <p className="text-sm bg-muted rounded-lg px-3 py-2">{request.accessInstructionsOncall}</p>
                    </div>
                  )}
                  {request.mapLinkOncall && (
                    <a
                      href={request.mapLinkOncall}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-2 text-sm text-secondary hover:underline"
                    >
                      <MapPin className="h-4 w-4" />
                      Open map / location link
                    </a>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        )}

        {/* Inspection actions */}
        {(isInspectionScheduled || isInspectionCompleted) && (
          <Card className="border-amber-200 bg-amber-50/50">
            <CardContent className="p-5 space-y-4">
              <p className="text-xs font-semibold text-amber-700 uppercase tracking-wide flex items-center gap-1.5">
                <Search className="h-3.5 w-3.5" />Inspection
              </p>

              {isInspectionCompleted && (
                <div className="flex items-center gap-2 text-sm text-blue-700">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>{t('jobs.detail.inspectionDone')}{typedJob.inspectionCompletedAt ? ` — ${format(new Date(typedJob.inspectionCompletedAt), 'MMM d, yyyy')}` : ''}</span>
                </div>
              )}

              {markSuccess && (
                <div className="flex items-start gap-2 text-sm text-blue-800 bg-blue-50 border border-blue-200 rounded-lg p-3">
                  <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" />
                  <p>{t('jobs.detail.markCompleteSuccess')}</p>
                </div>
              )}

              {isInspectionScheduled && !markSuccess && (
                <>
                  <p className="text-sm text-amber-800">
                    After completing the on-site inspection, mark it as done and submit your final quote so the customer can approve it.
                  </p>
                  <Button
                    onClick={handleMarkComplete}
                    disabled={markComplete.isPending}
                    className="w-full gap-2"
                  >
                    {markComplete.isPending ? (
                      <><Loader2 className="h-4 w-4 animate-spin" />Marking complete…</>
                    ) : (
                      <><CheckCircle2 className="h-4 w-4" />{t('jobs.detail.markComplete')}</>
                    )}
                  </Button>
                </>
              )}

              {isInspectionCompleted && typedJob.inviteToken && (
                <div className="space-y-3">
                  {!typedJob.finalQuoteStatus ? (
                    <>
                      <p className="text-sm text-blue-800">{t('jobs.detail.noFinalQuote')}</p>
                      <Button
                        onClick={() => navigate(`/provider/invites/${typedJob.inviteToken}`)}
                        className="gap-2"
                      >
                        <FileText className="h-4 w-4" />{t('jobs.detail.submitFinalQuote')}
                      </Button>
                    </>
                  ) : (
                    <>
                      <p className="text-sm text-blue-800">
                        {typedJob.finalQuoteEditable
                          ? 'Your final quote has been submitted. You can view or edit it below.'
                          : t('jobs.detail.finalQuoteLocked')}
                      </p>
                      <div className="flex gap-2 flex-wrap">
                        <Button
                          variant="outline"
                          onClick={() => navigate(`/provider/invites/${typedJob.inviteToken}?mode=view&jobId=${typedJob.id}`)}
                          className="gap-2"
                        >
                          <Eye className="h-4 w-4" />{t('jobs.detail.viewFinalQuote')}
                        </Button>
                        {typedJob.finalQuoteEditable && (
                          <Button
                            onClick={() => navigate(`/provider/invites/${typedJob.inviteToken}?mode=edit&jobId=${typedJob.id}`)}
                            className="gap-2"
                          >
                            <Edit2 className="h-4 w-4" />{t('jobs.detail.editFinalQuote')}
                          </Button>
                        )}
                      </div>
                    </>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        )}
      </div>
    </ProviderLayout>
  );
}

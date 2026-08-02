import React from 'react';
import { useLocation } from 'wouter';
import { ProviderLayout } from '@/components/provider-layout';
import { useListMyJobs, useMarkInspectionComplete } from '@workspace/api-client-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/empty-state';
import { useI18n } from '@/contexts/i18n-context';
import {
  Briefcase, MapPin, DollarSign, Clock, CheckCircle2, AlertTriangle,
  X, Search, FileText, Calendar, ChevronRight, Edit2, Eye, Loader2,
} from 'lucide-react';
import { format, formatDistanceToNow } from 'date-fns';

// ─── Types ────────────────────────────────────────────────────────────────────

interface EnrichedJob {
  id: string;
  jobNumber: string;
  status: string;
  categoryName?: string | null;
  areaName?: string | null;
  requestNumber?: string | null;
  finalPrice?: number | null;
  scheduledDate?: string | null;
  inspectionCompletedAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
  inviteToken?: string | null;
  finalQuoteStatus?: string | null;
  finalQuoteTotalClientPrice?: number | null;
  finalQuoteEditable?: boolean;
}

// ─── Display-status derivation ────────────────────────────────────────────────

function derivedStatus(job: EnrichedJob): string {
  if (job.status === 'inspection_completed') {
    return job.finalQuoteStatus ? 'final_quote_available' : 'final_quote_pending';
  }
  return job.status;
}

// ─── Status config ────────────────────────────────────────────────────────────

interface StatusConfig {
  label: string;
  badgeClass: string;
  icon: React.ElementType;
}

function useStatusConfig(t: (k: string) => string): Record<string, StatusConfig> {
  return {
    selected:               { label: t('jobs.status.selected'),              badgeClass: 'bg-[#EAF9F7] text-secondary border-secondary/30',           icon: Briefcase },
    scheduled:              { label: t('jobs.status.scheduled'),             badgeClass: 'bg-blue-50 text-blue-700 border-blue-200',                   icon: Calendar },
    in_progress:            { label: t('jobs.status.inProgress'),            badgeClass: 'bg-secondary/15 text-secondary border-secondary/30',         icon: Briefcase },
    awaiting_confirmation:  { label: t('jobs.status.awaitingConfirmation'),  badgeClass: 'bg-amber-50 text-amber-700 border-amber-200',                icon: Clock },
    completion_pending:     { label: t('jobs.status.awaitingConfirmation'),  badgeClass: 'bg-amber-50 text-amber-700 border-amber-200',                icon: Clock },
    completed:              { label: t('jobs.status.completed'),             badgeClass: 'bg-green-50 text-green-700 border-green-200',                icon: CheckCircle2 },
    issue:                  { label: t('jobs.status.issue'),                 badgeClass: 'bg-red-50 text-red-700 border-red-200',                      icon: AlertTriangle },
    issue_reported:         { label: t('jobs.status.issue'),                 badgeClass: 'bg-red-50 text-red-700 border-red-200',                      icon: AlertTriangle },
    cancelled:              { label: t('jobs.status.cancelled'),             badgeClass: 'bg-muted text-muted-foreground/70 border-border',            icon: X },
    inspection_scheduled:   { label: t('jobs.status.inspectionScheduled'),   badgeClass: 'bg-amber-50 text-amber-700 border-amber-200',                icon: Search },
    inspection_in_progress: { label: t('jobs.status.inspectionInProgress'),  badgeClass: 'bg-orange-50 text-orange-700 border-orange-200',             icon: Search },
    inspection_completed:   { label: t('jobs.status.inspectionCompleted'),   badgeClass: 'bg-blue-50 text-blue-700 border-blue-200',                   icon: CheckCircle2 },
    final_quote_pending:    { label: t('jobs.status.finalQuotePending'),     badgeClass: 'bg-violet-50 text-violet-700 border-violet-200',             icon: FileText },
    final_quote_available:  { label: t('jobs.status.finalQuoteAvailable'),   badgeClass: 'bg-green-50 text-green-700 border-green-200',                icon: FileText },
    provider_declined_by_customer: { label: t('jobs.status.providerDeclined'), badgeClass: 'bg-muted text-muted-foreground/70 border-border',          icon: X },
  };
}

// Pipeline grouping by display-status
const PIPELINE_SEGMENTS: { key: string; statusKeys: string[] }[] = [
  { key: 'inspection', statusKeys: ['inspection_scheduled', 'inspection_in_progress', 'final_quote_pending', 'final_quote_available'] },
  { key: 'active',     statusKeys: ['selected', 'scheduled', 'in_progress'] },
  { key: 'awaiting',   statusKeys: ['awaiting_confirmation', 'completion_pending'] },
  { key: 'completed',  statusKeys: ['completed'] },
  { key: 'issue',      statusKeys: ['issue', 'issue_reported'] },
  { key: 'cancelled',  statusKeys: ['cancelled', 'provider_declined_by_customer'] },
];

// ─── Job card ─────────────────────────────────────────────────────────────────

function JobCard({
  job,
  statusConfig,
}: {
  job: EnrichedJob;
  statusConfig: Record<string, StatusConfig>;
}) {
  const [, navigate] = useLocation();
  const { t } = useI18n();
  const markComplete = useMarkInspectionComplete();

  const ds = derivedStatus(job);
  const config = statusConfig[ds] ?? { label: ds, badgeClass: 'bg-muted text-muted-foreground border-border', icon: Briefcase };
  const Icon = config.icon;

  // Relevant date
  const relevantDate = React.useMemo(() => {
    if (job.inspectionCompletedAt) {
      return `Inspection: ${format(new Date(job.inspectionCompletedAt), 'MMM d')}`;
    }
    if (job.scheduledDate) return format(new Date(job.scheduledDate), 'MMM d, yyyy');
    return null;
  }, [job.inspectionCompletedAt, job.scheduledDate]);

  // Quote/payment status label
  const quoteLabel = React.useMemo(() => {
    if (!job.finalQuoteStatus) return null;
    if (job.finalQuoteStatus === 'selected' && job.finalQuoteTotalClientPrice != null) {
      return `AWG ${job.finalQuoteTotalClientPrice.toFixed(2)} · Accepted`;
    }
    if (job.finalQuoteStatus === 'not_selected') return 'Quote declined';
    if (job.finalQuoteTotalClientPrice != null) {
      return `AWG ${job.finalQuoteTotalClientPrice.toFixed(2)} quoted`;
    }
    return null;
  }, [job.finalQuoteStatus, job.finalQuoteTotalClientPrice]);

  // Last update
  const lastUpdated = React.useMemo(() => {
    const ts = job.updatedAt ?? job.createdAt;
    if (!ts) return null;
    try { return formatDistanceToNow(new Date(ts), { addSuffix: true }); } catch { return null; }
  }, [job.updatedAt, job.createdAt]);

  // Action handler
  const handleAction = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (ds === 'final_quote_pending' && job.inviteToken) {
      navigate(`/provider/invites/${job.inviteToken}?jobId=${job.id}`);
    } else if (ds === 'final_quote_available' && job.inviteToken) {
      const mode = job.finalQuoteEditable ? 'edit' : 'view';
      navigate(`/provider/invites/${job.inviteToken}?mode=${mode}&jobId=${job.id}`);
    } else if (ds === 'inspection_in_progress') {
      markComplete.mutate({ id: job.id }, { onSuccess: () => navigate(`/provider/jobs/${job.id}`) });
    } else {
      navigate(`/provider/jobs/${job.id}`);
    }
  };

  const actionLabel = (() => {
    switch (ds) {
      case 'final_quote_pending':    return t('jobs.action.submitFinalQuote');
      case 'final_quote_available':  return job.finalQuoteEditable ? t('jobs.action.editFinalQuote') : t('jobs.action.viewFinalQuote');
      case 'inspection_in_progress': return t('jobs.detail.markComplete');
      case 'completion_pending':
      case 'awaiting_confirmation':  return t('jobs.action.awaitingConfirmation');
      case 'completed':              return t('jobs.action.viewCompletedJob');
      default:                       return t('jobs.action.openJob');
    }
  })();

  const isPassive = ds === 'completion_pending' || ds === 'awaiting_confirmation';
  const isPrimary = ds === 'final_quote_pending' || ds === 'final_quote_available';

  return (
    <Card className="hover:border-secondary/30 hover:shadow-sm transition-all">
      <CardContent className="p-4">
        <div className="flex items-start gap-3">
          {/* Status icon */}
          <div className={`h-9 w-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${config.badgeClass}`}>
            <Icon className="h-4 w-4" />
          </div>

          {/* Main content */}
          <div className="flex-1 min-w-0 space-y-1.5">
            {/* Request number + status badge */}
            <div className="flex items-center gap-2 flex-wrap">
              {job.requestNumber && (
                <span className="font-mono text-xs text-muted-foreground">{job.requestNumber}</span>
              )}
              <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full border ${config.badgeClass}`}>
                {config.label}
              </span>
            </div>

            {/* Job title (category name) */}
            {job.categoryName && (
              <p className="text-sm font-medium leading-tight">{job.categoryName}</p>
            )}

            {/* Details row */}
            <div className="flex items-center flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
              {job.areaName && (
                <span className="flex items-center gap-1">
                  <MapPin className="h-3 w-3" />{job.areaName}
                </span>
              )}
              {relevantDate && (
                <span className="flex items-center gap-1">
                  <Clock className="h-3 w-3" />{relevantDate}
                </span>
              )}
              {job.finalPrice != null && (
                <span className="flex items-center gap-1 font-medium text-foreground">
                  <DollarSign className="h-3 w-3" />AWG {job.finalPrice.toFixed(2)}
                </span>
              )}
              {quoteLabel && (
                <span className="flex items-center gap-1 text-secondary">
                  <FileText className="h-3 w-3" />{quoteLabel}
                </span>
              )}
            </div>

            {/* Last update */}
            {lastUpdated && (
              <p className="text-[10px] text-muted-foreground/60">{lastUpdated}</p>
            )}
          </div>

          {/* Action */}
          <div className="shrink-0 self-center ml-1">
            {isPassive ? (
              <ChevronRight
                className="h-4 w-4 text-muted-foreground cursor-pointer hover:text-foreground transition-colors"
                onClick={() => navigate(`/provider/jobs/${job.id}`)}
              />
            ) : (
              <Button
                size="sm"
                variant={isPrimary ? 'default' : 'outline'}
                className="text-xs h-8 px-2.5 gap-1 whitespace-nowrap"
                onClick={handleAction}
                disabled={ds === 'inspection_in_progress' && markComplete.isPending}
              >
                {ds === 'inspection_in_progress' && markComplete.isPending
                  ? <Loader2 className="h-3 w-3 animate-spin" />
                  : ds === 'final_quote_available' && !job.finalQuoteEditable
                    ? <Eye className="h-3 w-3" />
                    : ds === 'final_quote_available' && job.finalQuoteEditable
                      ? <Edit2 className="h-3 w-3" />
                      : null
                }
                {actionLabel}
              </Button>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

// ─── Page ─────────────────────────────────────────────────────────────────────

export default function ProviderJobsPage() {
  const { data: rawJobs, isLoading } = useListMyJobs();
  const { t } = useI18n();
  const statusConfig = useStatusConfig(t);
  const jobs = rawJobs as unknown as EnrichedJob[] | undefined;

  return (
    <ProviderLayout>
      <div className="space-y-6">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold">{t('provider.jobs')}</h1>
          <p className="text-sm text-muted-foreground mt-1">{t('jobs.subtitle')}</p>
        </div>

        {isLoading ? (
          <div className="space-y-3">
            {[0, 1, 2].map(i => (
              <Card key={i} className="animate-pulse">
                <CardContent className="p-4">
                  <div className="flex gap-3">
                    <div className="h-9 w-9 rounded-xl bg-muted shrink-0" />
                    <div className="flex-1 space-y-2">
                      <div className="h-3 bg-muted rounded w-24" />
                      <div className="h-3 bg-muted rounded w-1/2" />
                      <div className="h-3 bg-muted rounded w-1/3" />
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        ) : jobs && jobs.length > 0 ? (
          <div className="space-y-8">
            {PIPELINE_SEGMENTS.map(seg => {
              const segJobs = jobs.filter(j => seg.statusKeys.includes(derivedStatus(j)));
              if (segJobs.length === 0) return null;
              return (
                <div key={seg.key}>
                  <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-3">
                    {t(`jobs.pipeline.${seg.key}`)} · {segJobs.length}
                  </h2>
                  <div className="space-y-2">
                    {segJobs.map(job => (
                      <JobCard key={job.id} job={job} statusConfig={statusConfig} />
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <EmptyState
            icon={Briefcase}
            title={t('jobs.empty')}
            description={t('jobs.emptyDesc')}
          />
        )}
      </div>
    </ProviderLayout>
  );
}

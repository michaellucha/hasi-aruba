import { useLocation } from 'wouter';
import { ProviderLayout } from '@/components/provider-layout';
import { useListMyJobs } from '@workspace/api-client-react';
import { Card, CardContent } from '@/components/ui/card';
import { EmptyState } from '@/components/empty-state';
import { useI18n } from '@/contexts/i18n-context';
import { Briefcase, MapPin, Tag, DollarSign, Clock, ChevronRight, CheckCircle2, AlertTriangle, X, Search } from 'lucide-react';

// ─── Status helpers ───────────────────────────────────────────────────────────

type JobStatus =
  | 'selected'
  | 'scheduled'
  | 'in_progress'
  | 'awaiting_confirmation'
  | 'completed'
  | 'issue'
  | 'cancelled';

interface StatusConfig {
  label: string;
  badgeClass: string;
  icon: React.ElementType;
}

function useStatusConfig(t: (k: string) => string): Record<string, StatusConfig> {
  return {
    selected:              { label: t('jobs.status.selected'),              badgeClass: 'bg-[#EAF9F7] text-secondary border-secondary/30',          icon: Briefcase },
    scheduled:             { label: t('jobs.status.scheduled'),             badgeClass: 'bg-blue-50 text-blue-700 border-blue-200',                  icon: Clock },
    in_progress:           { label: t('jobs.status.inProgress'),            badgeClass: 'bg-secondary/15 text-secondary border-secondary/30',        icon: Briefcase },
    awaiting_confirmation: { label: t('jobs.status.awaitingConfirmation'),  badgeClass: 'bg-amber-50 text-amber-700 border-amber-200',               icon: Clock },
    completion_pending:    { label: t('jobs.status.awaitingConfirmation'),  badgeClass: 'bg-amber-50 text-amber-700 border-amber-200',               icon: Clock },
    completed:             { label: t('jobs.status.completed'),             badgeClass: 'bg-green-50 text-green-700 border-green-200',               icon: CheckCircle2 },
    issue:                 { label: t('jobs.status.issue'),                 badgeClass: 'bg-red-50 text-red-700 border-red-200',                    icon: AlertTriangle },
    issue_reported:        { label: t('jobs.status.issue'),                 badgeClass: 'bg-red-50 text-red-700 border-red-200',                    icon: AlertTriangle },
    cancelled:             { label: t('jobs.status.cancelled'),             badgeClass: 'bg-muted text-muted-foreground/70 border-border',           icon: X },
    // Inspection statuses
    inspection_scheduled:  { label: t('jobs.status.inspectionScheduled'),   badgeClass: 'bg-amber-50 text-amber-700 border-amber-200',               icon: Search },
    inspection_completed:  { label: t('jobs.status.inspectionCompleted'),   badgeClass: 'bg-blue-50 text-blue-700 border-blue-200',                  icon: CheckCircle2 },
    provider_declined_by_customer: { label: t('jobs.status.providerDeclined'), badgeClass: 'bg-muted text-muted-foreground/70 border-border',        icon: X },
  };
}

const PIPELINE_SEGMENTS: { key: string; statusKeys: string[] }[] = [
  { key: 'inspection', statusKeys: ['inspection_scheduled', 'inspection_completed'] },
  { key: 'active',     statusKeys: ['selected', 'scheduled', 'in_progress'] },
  { key: 'awaiting',   statusKeys: ['awaiting_confirmation', 'completion_pending'] },
  { key: 'completed',  statusKeys: ['completed'] },
  { key: 'issue',      statusKeys: ['issue', 'issue_reported'] },
  { key: 'cancelled',  statusKeys: ['cancelled', 'provider_declined_by_customer'] },
];

// ─── Job card ─────────────────────────────────────────────────────────────────

interface Job {
  id: string;
  jobNumber: string;
  status: string;
  categoryName?: string | null;
  areaName?: string | null;
  finalPrice?: number | null;
  scheduledDate?: string | null;
  createdAt?: string;
}

function JobCard({ job, config }: { job: Job; config: StatusConfig }) {
  const [, navigate] = useLocation();
  const Icon = config.icon;

  return (
    <Card
      className="hover:border-secondary/30 hover:shadow-sm transition-all group cursor-pointer"
      onClick={() => navigate(`/provider/jobs/${job.id}`)}
    >
      <CardContent className="p-4">
        <div className="flex items-start gap-3">
          <div className={`h-9 w-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${config.badgeClass}`}>
            <Icon className="h-4 w-4" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 mb-1 flex-wrap">
              <span className="font-mono text-xs text-muted-foreground">{job.jobNumber}</span>
              <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full border ${config.badgeClass}`}>
                {config.label}
              </span>
            </div>
            <div className="flex items-center flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
              {job.categoryName && (
                <span className="flex items-center gap-1">
                  <Tag className="h-3 w-3" />{job.categoryName}
                </span>
              )}
              {job.areaName && (
                <span className="flex items-center gap-1">
                  <MapPin className="h-3 w-3" />{job.areaName}
                </span>
              )}
              {job.finalPrice != null && (
                <span className="flex items-center gap-1 font-medium text-foreground">
                  <DollarSign className="h-3 w-3" />AWG {job.finalPrice.toFixed(2)}
                </span>
              )}
              {job.scheduledDate && (
                <span className="flex items-center gap-1">
                  <Clock className="h-3 w-3" />{new Date(job.scheduledDate).toLocaleDateString()}
                </span>
              )}
            </div>
          </div>
          <ChevronRight className="h-4 w-4 text-muted-foreground shrink-0 mt-2.5 group-hover:text-foreground transition-colors" />
        </div>
      </CardContent>
    </Card>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────

export default function ProviderJobsPage() {
  const { data: jobs, isLoading } = useListMyJobs();
  const { t } = useI18n();
  const statusConfig = useStatusConfig(t);

  const getConfig = (status: string): StatusConfig =>
    statusConfig[status] ?? { label: status, badgeClass: 'bg-muted text-muted-foreground border-border', icon: Briefcase };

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
                    <div className="flex-1">
                      <div className="h-3 bg-muted rounded w-24 mb-2" />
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
              const segJobs = jobs.filter(j => seg.statusKeys.includes(j.status));
              if (segJobs.length === 0) return null;
              const segKey = `jobs.pipeline.${seg.key}`;
              return (
                <div key={seg.key}>
                  <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-3">
                    {t(segKey)} · {segJobs.length}
                  </h2>
                  <div className="space-y-2">
                    {segJobs.map(job => (
                      <JobCard key={job.id} job={job as Job} config={getConfig(job.status)} />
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

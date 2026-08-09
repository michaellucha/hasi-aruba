import React, { useState } from 'react';
import { AdminLayout } from '@/components/admin-layout';
import { useAdminListJobs as useGetAdminJobs } from '@workspace/api-client-react';
import { Link } from 'wouter';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import {
  Briefcase, Calendar, CheckCircle2, Clock, DollarSign,
  ChevronLeft, ChevronRight, User, Loader2,
} from 'lucide-react';
import { format } from 'date-fns';

const JOB_STATUS_LABELS: Record<string, { label: string; cls: string }> = {
  selected:              { label: 'Selected',              cls: 'bg-sky-50 text-sky-700 border-sky-200' },
  inspection_scheduled:  { label: 'Inspection Scheduled',  cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  inspection_completed:  { label: 'Inspection Completed',  cls: 'bg-blue-50 text-blue-700 border-blue-200' },
  in_progress:           { label: 'In Progress',           cls: 'bg-[#EAF9F7] text-secondary border-secondary/30' },
  work_in_progress:      { label: 'In Progress',           cls: 'bg-[#EAF9F7] text-secondary border-secondary/30' },
  awaiting_confirmation: { label: 'Awaiting Confirmation', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  completion_pending:    { label: 'Awaiting Confirmation', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  completed:             { label: 'Completed',             cls: 'bg-green-50 text-green-700 border-green-200' },
  cancelled:             { label: 'Cancelled',             cls: 'bg-muted text-muted-foreground/70 border-border' },
  dispute:               { label: 'Dispute',               cls: 'bg-red-50 text-red-700 border-red-200' },
};

function StatusBadge({ status }: { status: string }) {
  const cfg = JOB_STATUS_LABELS[status] ?? { label: status, cls: 'bg-muted text-muted-foreground border-border' };
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold border ${cfg.cls}`}>
      {cfg.label}
    </span>
  );
}

function AppointmentCell({
  proposedAt,
  windowEndAt,
  confirmedAt,
}: {
  proposedAt: string | null;
  windowEndAt: string | null;
  confirmedAt: string | null;
}) {
  if (!proposedAt) {
    return <span className="text-muted-foreground/50 text-xs">—</span>;
  }
  const d = new Date(proposedAt);
  const dateStr = format(d, 'EEE d MMM');
  const timeStr = format(d, 'HH:mm');
  const endStr = windowEndAt ? ` – ${format(new Date(windowEndAt), 'HH:mm')}` : '';

  return (
    <div className="flex flex-col gap-0.5">
      <div className="flex items-center gap-1 text-sm font-medium">
        <Calendar className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
        {dateStr}
      </div>
      <div className="text-xs text-muted-foreground">
        {timeStr}{endStr}
      </div>
      {confirmedAt ? (
        <div className="flex items-center gap-1 text-xs text-green-600 font-medium">
          <CheckCircle2 className="h-3 w-3" />
          Confirmed
        </div>
      ) : (
        <div className="flex items-center gap-1 text-xs text-amber-600">
          <Clock className="h-3 w-3" />
          Awaiting confirmation
        </div>
      )}
    </div>
  );
}

const LIMIT = 25;

export default function AdminJobsPage() {
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState<string>('');

  const { data, isLoading } = useGetAdminJobs(
    { page, limit: LIMIT, ...(statusFilter ? { status: statusFilter } : {}) },
  );

  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / LIMIT));

  return (
    <AdminLayout>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div>
            <h1 className="font-display text-2xl font-bold">Jobs</h1>
            <p className="text-muted-foreground text-sm mt-1">All active and completed jobs</p>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={statusFilter}
              onChange={e => { setStatusFilter(e.target.value); setPage(1); }}
              className="text-sm border rounded-md px-3 py-1.5 bg-background focus:outline-none focus:ring-1 focus:ring-primary"
            >
              <option value="">All statuses</option>
              {Object.entries(JOB_STATUS_LABELS).map(([v, { label }]) => (
                <option key={v} value={v}>{label}</option>
              ))}
            </select>
          </div>
        </div>

        {/* Table */}
        <Card>
          <CardContent className="p-0">
            {isLoading ? (
              <div className="flex items-center justify-center py-20 text-muted-foreground gap-3">
                <Loader2 className="h-5 w-5 animate-spin" />
                <span className="text-sm">Loading jobs…</span>
              </div>
            ) : !data?.items?.length ? (
              <div className="flex flex-col items-center justify-center py-20 gap-3 text-muted-foreground">
                <Briefcase className="h-10 w-10 opacity-30" />
                <p className="text-sm">No jobs found</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                      <th className="text-left px-5 py-3">Job</th>
                      <th className="text-left px-4 py-3">Request</th>
                      <th className="text-left px-4 py-3">Provider</th>
                      <th className="text-left px-4 py-3">Status</th>
                      <th className="text-left px-4 py-3">Scheduled</th>
                      <th className="text-left px-4 py-3">Price</th>
                      <th className="text-left px-4 py-3">Created</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {data.items.map(job => (
                      <tr key={job.id} className="hover:bg-muted/30 transition-colors">
                        <td className="px-5 py-4">
                          <Link href={`/admin/jobs/${job.id}`}>
                            <span className="font-mono text-xs font-semibold text-primary hover:underline">
                              {job.jobNumber}
                            </span>
                          </Link>
                        </td>
                        <td className="px-4 py-4 max-w-[180px]">
                          <p className="font-mono text-xs text-muted-foreground">{job.requestNumber}</p>
                          {job.title && (
                            <p className="text-sm font-medium truncate mt-0.5">{job.title}</p>
                          )}
                        </td>
                        <td className="px-4 py-4">
                          <div className="flex items-center gap-1.5">
                            <User className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                            <span className="text-sm">{job.providerName}</span>
                          </div>
                        </td>
                        <td className="px-4 py-4">
                          <StatusBadge status={job.status} />
                        </td>
                        <td className="px-4 py-4">
                          <AppointmentCell
                            proposedAt={job.proposedAppointmentAt ?? null}
                            windowEndAt={job.appointmentWindowEndAt ?? null}
                            confirmedAt={job.appointmentConfirmedAt ?? null}
                          />
                        </td>
                        <td className="px-4 py-4">
                          {job.finalPrice != null ? (
                            <div className="flex items-center gap-1 text-sm font-semibold">
                              <DollarSign className="h-3.5 w-3.5 text-muted-foreground" />
                              AWG {job.finalPrice.toLocaleString()}
                            </div>
                          ) : (
                            <span className="text-xs text-muted-foreground/50">—</span>
                          )}
                        </td>
                        <td className="px-4 py-4 text-xs text-muted-foreground whitespace-nowrap">
                          {format(new Date(job.createdAt), 'MMM d, yyyy')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="flex items-center justify-between text-sm text-muted-foreground">
            <span>
              {total} job{total !== 1 ? 's' : ''} · page {page} of {totalPages}
            </span>
            <div className="flex items-center gap-2">
              <Button
                variant="outline" size="sm"
                onClick={() => setPage(p => Math.max(1, p - 1))}
                disabled={page === 1}
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <Button
                variant="outline" size="sm"
                onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                disabled={page === totalPages}
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        )}
      </div>
    </AdminLayout>
  );
}

/**
 * One list of a provider's work: Hasi Public invites and jobs plus Hasi Direct assignments.
 * Reads the existing endpoints only (no new API); each item keeps its source and links to the
 * existing detail page, so every current flow (quotes, final quotes, Direct accept/complete) stays.
 */
import { useQuery } from '@tanstack/react-query';
import { useGetMyProviderProfile, useListMyJobs } from '@workspace/api-client-react';
import { useAuth } from '@/contexts/auth-context';

export type WorkSource = 'public' | 'direct';
/** Where a job stands on the track; "closed" is off the track (expired, declined, cancelled). */
export type WorkStage = 'new' | 'booked' | 'doing' | 'done' | 'closed';

export interface WorkItem {
  key: string;
  source: WorkSource;
  title: string;
  /** Area for Public, property (and company) for Direct. */
  place: string | null;
  company: string | null;
  reference: string | null;
  stage: WorkStage;
  /** The provider must act now (answer, accept, send a final price, sort out a problem). */
  needsMe: boolean;
  urgent: boolean;
  /** i18n key for the one-line status, plus values for {date} / {n}. */
  statusKey: string;
  statusVars?: Record<string, string>;
  /** Tone of the status line. */
  tone: 'action' | 'waiting' | 'neutral' | 'problem' | 'done';
  /** i18n key of the main action, and where it goes (an existing page). */
  actionKey: string;
  href: string;
  amountAwg: number | null;
  /** Appointment or due date (ISO), when known. */
  when: string | null;
  /** For sorting: newest activity first. */
  sortAt: number;
}

// ─── Raw shapes (subset of what the existing endpoints return) ───────────────

interface RawInvite {
  id: string;
  inviteToken: string;
  status: string;
  expiresAt: string | null;
  sentAt: string | null;
  requestNumber: string | null;
  title: string | null;
  categoryName: string | null;
  areaName: string | null;
  isEarlyAccess?: boolean;
  earlyAccessExpiresAt?: string | null;
}

interface RawJob {
  id: string;
  jobNumber: string;
  status: string;
  title?: string | null;
  categoryName?: string | null;
  areaName?: string | null;
  requestNumber?: string | null;
  finalPrice?: number | null;
  scheduledDate?: string | null;
  proposedAppointmentAt?: string | null;
  appointmentConfirmedAt?: string | null;
  appointmentChangeRequestedAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
  inviteToken?: string | null;
  finalQuoteStatus?: string | null;
  finalQuoteTotalClientPrice?: number | null;
  finalQuoteEditable?: boolean;
}

interface RawAssignment {
  id: string;
  assignmentNumber: string;
  status?: string;
  inviteStatus: string;
  propertyName?: string;
  title?: string;
  priority?: string | null;
  labourPrice?: number | null;
  requestedCompletionDate?: string | null;
  invitedAt?: string;
  respondedAt?: string | null;
  createdAt?: string;
  clientOrg?: { id?: string; name?: string };
}

const ts = (...d: (string | null | undefined)[]) => {
  for (const x of d) { const n = x ? Date.parse(x) : NaN; if (!Number.isNaN(n)) return n; }
  return 0;
};

// ─── Mapping ─────────────────────────────────────────────────────────────────

export function inviteToWork(inv: RawInvite, now = Date.now()): WorkItem | null {
  // A responded invite continues as a job (or waits for the customer); show it once.
  const expired = inv.expiresAt ? Date.parse(inv.expiresAt) < now : false;
  const responded = inv.status === 'responded';
  const declined = inv.status === 'declined';
  const pending = !expired && !responded && !declined && inv.status !== 'cancelled' && inv.status !== 'closed';
  const base = {
    key: `invite:${inv.id}`,
    source: 'public' as const,
    title: inv.title || inv.categoryName || '',
    place: inv.areaName,
    company: null,
    reference: inv.requestNumber,
    urgent: false,
    amountAwg: null,
    when: null,
    href: `/provider/invites/${inv.inviteToken}`,
    sortAt: ts(inv.sentAt),
  };
  if (pending) {
    const earlyMs = inv.isEarlyAccess && inv.earlyAccessExpiresAt ? Date.parse(inv.earlyAccessExpiresAt) - now : -1;
    const soon = inv.expiresAt ? Date.parse(inv.expiresAt) - now < 24 * 3600e3 : false;
    return {
      ...base, stage: 'new', needsMe: true, tone: 'action', actionKey: 'pw.act.sendPrice',
      urgent: soon,
      statusKey: earlyMs > 0 ? 'pw.status.earlyAccess' : inv.expiresAt ? (soon ? 'pw.status.answerSoon' : 'pw.status.answerBy') : 'pw.status.waitingCustomer',
      statusVars: earlyMs > 0 ? { n: String(Math.ceil(earlyMs / 60000)) } : inv.expiresAt ? { date: inv.expiresAt } : undefined,
    };
  }
  // Answered and still open: the customer is choosing. (Once chosen, it shows as a job instead.)
  if (responded && !expired) {
    return { ...base, stage: 'new', needsMe: false, tone: 'waiting', actionKey: 'pw.act.view', statusKey: 'pw.status.waitingCustomer' };
  }
  return { ...base, stage: 'closed', needsMe: false, tone: 'neutral', actionKey: 'pw.act.view', statusKey: declined ? 'pw.status.declined' : 'pw.status.closed' };
}

/** A reported problem asks for the provider's attention for this long; after that it stays in the list, without the badge. */
const DISPUTE_ATTENTION_MS = 14 * 24 * 3600e3;

export function jobToWork(job: RawJob, now = Date.now()): WorkItem {
  const s = job.status;
  const finalQuoteHref = (mode?: string) =>
    job.inviteToken ? `/provider/invites/${job.inviteToken}?${mode ? `mode=${mode}&` : ''}jobId=${job.id}` : `/provider/jobs/${job.id}`;
  const base = {
    key: `job:${job.id}`,
    source: 'public' as const,
    title: job.title || job.categoryName || job.jobNumber,
    place: job.areaName ?? null,
    company: null,
    reference: job.requestNumber ?? job.jobNumber,
    urgent: false,
    amountAwg: job.finalPrice ?? job.finalQuoteTotalClientPrice ?? null,
    when: job.proposedAppointmentAt ?? job.scheduledDate ?? null,
    href: `/provider/jobs/${job.id}`,
    sortAt: ts(job.updatedAt, job.createdAt),
  };
  switch (s) {
    case 'inspection_completed':
      if (!job.finalQuoteStatus) {
        return { ...base, stage: 'new', needsMe: true, tone: 'action', statusKey: 'pw.status.sendFinal', actionKey: 'pw.act.sendFinal', href: finalQuoteHref() };
      }
      return { ...base, stage: 'new', needsMe: false, tone: 'waiting', statusKey: 'pw.status.waitingCustomer', actionKey: 'pw.act.viewFinal', href: finalQuoteHref(job.finalQuoteEditable ? 'edit' : 'view') };
    case 'inspection_scheduled':
      return { ...base, stage: 'booked', needsMe: false, tone: 'neutral', statusKey: 'pw.status.inspection', actionKey: 'pw.act.open' };
    case 'inspection_in_progress':
      return { ...base, stage: 'doing', needsMe: false, tone: 'neutral', statusKey: 'pw.status.inspection', actionKey: 'pw.act.markVisit' };
    case 'selected':
      // The job stays "selected" while the time is agreed: no time yet, the customer asked for
      // another time, the customer confirmed, or the customer still has to answer.
      if (!job.proposedAppointmentAt) {
        return { ...base, stage: 'booked', needsMe: true, tone: 'action', statusKey: 'pw.status.planTime', actionKey: 'pw.act.plan' };
      }
      if (job.appointmentChangeRequestedAt) {
        return { ...base, stage: 'booked', needsMe: true, tone: 'action', statusKey: 'pw.status.changeTime', actionKey: 'pw.act.plan' };
      }
      if (job.appointmentConfirmedAt) {
        return { ...base, stage: 'booked', needsMe: false, tone: 'done', statusKey: 'pw.status.timeConfirmed', actionKey: 'pw.act.open' };
      }
      return { ...base, stage: 'booked', needsMe: false, tone: 'waiting', statusKey: 'pw.status.waitingConfirm', actionKey: 'pw.act.open' };
    case 'scheduled':
      return { ...base, stage: 'booked', needsMe: false, tone: 'neutral', statusKey: 'pw.stage.booked', actionKey: 'pw.act.open' };
    case 'in_progress':
      return { ...base, stage: 'doing', needsMe: false, tone: 'neutral', statusKey: 'pw.stage.doing', actionKey: 'pw.act.open' };
    case 'awaiting_confirmation':
    case 'completion_pending':
      return { ...base, stage: 'done', needsMe: false, tone: 'waiting', statusKey: 'pw.status.waitingConfirm', actionKey: 'pw.act.view' };
    case 'completed':
      return { ...base, stage: 'done', needsMe: false, tone: 'done', statusKey: 'pw.status.completed', actionKey: 'pw.act.view' };
    case 'dispute': // the customer said the job was not done right (set when they answer the completion question)
    case 'issue':
    case 'issue_reported':
      return { ...base, stage: 'doing', needsMe: now - base.sortAt < DISPUTE_ATTENTION_MS, tone: 'problem', statusKey: 'pw.status.issue', actionKey: 'pw.act.open' };
    case 'cancelled':
    case 'provider_declined_by_customer':
      return { ...base, stage: 'closed', needsMe: false, tone: 'neutral', statusKey: 'pw.status.cancelled', actionKey: 'pw.act.view' };
    default:
      return { ...base, stage: 'booked', needsMe: false, tone: 'neutral', statusKey: 'pw.stage.booked', actionKey: 'pw.act.open' };
  }
}

export function assignmentToWork(a: RawAssignment): WorkItem {
  const base = {
    key: `direct:${a.id}`,
    source: 'direct' as const,
    title: a.title || a.propertyName || a.assignmentNumber,
    place: a.title ? (a.propertyName ?? null) : null,
    company: a.clientOrg?.name ?? null,
    reference: a.assignmentNumber,
    urgent: a.priority === 'urgent' || a.priority === 'high',
    amountAwg: a.labourPrice ?? null,
    when: a.requestedCompletionDate ?? null,
    href: `/provider/direct/${a.id}`,
    sortAt: ts(a.respondedAt, a.invitedAt, a.createdAt),
  };
  if (a.inviteStatus === 'locked_out') {
    return { ...base, title: a.assignmentNumber, place: null, stage: 'closed', needsMe: false, tone: 'neutral', statusKey: 'pw.status.closed', actionKey: 'pw.act.view' };
  }
  if (a.inviteStatus === 'declined') {
    return { ...base, title: a.assignmentNumber, place: null, stage: 'closed', needsMe: false, tone: 'neutral', statusKey: 'pw.status.declined', actionKey: 'pw.act.view' };
  }
  if (a.inviteStatus === 'invited') {
    return { ...base, stage: 'new', needsMe: true, tone: 'action', statusKey: a.requestedCompletionDate ? 'pw.status.dueBy' : 'pw.stage.accept', statusVars: a.requestedCompletionDate ? { date: a.requestedCompletionDate } : undefined, actionKey: 'pw.act.accept' };
  }
  switch (a.status) {
    case 'accepted':
      return { ...base, stage: 'booked', needsMe: false, tone: 'neutral', statusKey: a.requestedCompletionDate ? 'pw.status.dueBy' : 'pw.stage.booked', statusVars: a.requestedCompletionDate ? { date: a.requestedCompletionDate } : undefined, actionKey: 'pw.act.start' };
    case 'in_progress':
      return { ...base, stage: 'doing', needsMe: false, tone: 'neutral', statusKey: 'pw.stage.doing', actionKey: 'pw.act.finish' };
    case 'changes_requested': // Hasi sent the completion back with notes
      return { ...base, stage: 'doing', needsMe: true, tone: 'problem', statusKey: 'pw.status.changesRequested', actionKey: 'pw.act.fix' };
    case 'completion_rejected':
      return { ...base, stage: 'doing', needsMe: true, tone: 'problem', statusKey: 'pw.status.completionRejected', actionKey: 'pw.act.fix' };
    case 'provider_marked_complete':
      return { ...base, stage: 'done', needsMe: false, tone: 'waiting', statusKey: 'pw.status.waitingHasi', actionKey: 'pw.act.view' };
    case 'admin_approved':
    case 'ready_for_invoice':
      return { ...base, stage: 'done', needsMe: false, tone: 'done', statusKey: 'pw.status.completed', actionKey: 'pw.act.view' };
    case 'invoiced':
      return { ...base, stage: 'done', needsMe: false, tone: 'done', statusKey: 'pw.status.invoiced', actionKey: 'pw.act.view' };
    case 'cancelled':
    case 'declined':
      return { ...base, stage: 'closed', needsMe: false, tone: 'neutral', statusKey: 'pw.status.cancelled', actionKey: 'pw.act.view' };
    default:
      return { ...base, stage: 'booked', needsMe: false, tone: 'neutral', statusKey: 'pw.stage.booked', actionKey: 'pw.act.open' };
  }
}

/** Needs-me first, then newest. */
export function sortWork(items: WorkItem[]): WorkItem[] {
  return [...items].sort((a, b) => Number(b.needsMe) - Number(a.needsMe) || Number(b.urgent) - Number(a.urgent) || b.sortAt - a.sortAt);
}

// ─── Hook ────────────────────────────────────────────────────────────────────

async function getJson<T>(url: string, token: string): Promise<T> {
  const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!r.ok) {
    const err = new Error(`HTTP ${r.status}`) as Error & { status?: number };
    err.status = r.status;
    throw err;
  }
  return r.json() as Promise<T>;
}

export function useProviderWork() {
  const { token } = useAuth();
  const { data: profile } = useGetMyProviderProfile();
  const hasDirect = !!(profile as { hasDirectApproved?: boolean } | undefined)?.hasDirectApproved;

  const jobsQ = useListMyJobs(undefined, { query: { refetchInterval: 60_000 } as never });
  const invitesQ = useQuery({
    queryKey: ['provider-work', 'invites', token],
    enabled: !!token,
    refetchInterval: 60_000,
    retry: (n, e) => (e as { status?: number }).status !== 403 && n < 2,
    queryFn: () => getJson<RawInvite[]>('/api/provider/invites', token!),
  });
  const directQ = useQuery({
    queryKey: ['provider-work', 'direct', token],
    enabled: !!token && hasDirect,
    refetchInterval: 30_000,
    queryFn: () => getJson<RawAssignment[]>('/api/provider/direct/assignments', token!),
  });

  const now = Date.now();
  const items: WorkItem[] = [];
  for (const inv of invitesQ.data ?? []) {
    const w = inviteToWork(inv, now);
    // A responded invite that already became a job is shown as that job.
    if (w && !(inv.status === 'responded' && (jobsQ.data as RawJob[] | undefined)?.some(j => j.inviteToken === inv.inviteToken))) items.push(w);
  }
  for (const j of (jobsQ.data as unknown as RawJob[] | undefined) ?? []) items.push(jobToWork(j, now));
  for (const a of directQ.data ?? []) items.push(assignmentToWork(a));

  const agreementNeeded = (invitesQ.error as { status?: number } | null)?.status === 403;
  return {
    items: sortWork(items),
    hasDirect,
    isLoading: jobsQ.isLoading || invitesQ.isLoading || (hasDirect && directQ.isLoading),
    isError: jobsQ.isError || (invitesQ.isError && !agreementNeeded) || directQ.isError,
    agreementNeeded,
    refetch: () => { void jobsQ.refetch(); void invitesQ.refetch(); if (hasDirect) void directQ.refetch(); },
  };
}

/** Replace {name} style placeholders. */
export function fill(text: string, vars?: Record<string, string | number>): string {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
}

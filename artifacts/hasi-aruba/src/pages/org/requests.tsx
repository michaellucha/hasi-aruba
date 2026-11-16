/**
 * /org/requests — Organization Service Requests & Active Triage.
 *
 * API: GET /api/org/assignments → OrgAssignment[]
 */
import { useState, useEffect, useCallback, useRef } from 'react';
import { Link, useSearch } from 'wouter';
import { OrgLayout } from '@/components/org/org-layout';
import { useOrgAuth } from '@/contexts/org-auth-context';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Loader2,
  Plus,
  Search,
  Clock,
  Building2,
  ChevronRight,
  RefreshCcw,
  AlertCircle,
  Calendar,
  AlertTriangle,
  Filter,
  Wrench,
} from 'lucide-react';
import { format } from 'date-fns';
import { calendarDate } from '@/lib/utils';

const API = import.meta.env.BASE_URL.replace(/\/$/, '');

interface OrgAssignment {
  id: string;
  assignmentNumber: string | null;
  title: string;
  status: string;
  propertyName: string | null;
  priority: string | null;
  categoryName?: string | null;
  createdAt: string;
  requestedCompletionDate: string | null;
  appointmentDatetime?: string | null;
  agreedAmount?: number | null;
}

const STATUS_COLORS: Record<string, string> = {
  draft: 'bg-gray-100 text-gray-700 border-gray-200',
  invited: 'bg-blue-50 text-blue-700 border-blue-200',
  accepted: 'bg-purple-50 text-purple-700 border-purple-200',
  inspection_scheduled: 'bg-amber-50 text-amber-800 border-amber-200',
  inspection_done: 'bg-amber-50 text-amber-800 border-amber-200',
  quoted: 'bg-orange-50 text-orange-800 border-orange-200',
  quote_accepted: 'bg-teal-50 text-teal-700 border-teal-200',
  quote_declined: 'bg-red-50 text-red-700 border-red-200',
  in_progress: 'bg-blue-50 text-blue-700 border-blue-200',
  provider_marked_complete: 'bg-teal-50 text-teal-700 border-teal-200',
  changes_requested: 'bg-orange-50 text-orange-700 border-orange-200',
  admin_approved: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  ready_for_invoice: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  invoiced: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  completed: 'bg-gray-100 text-gray-600 border-gray-200',
  cancelled: 'bg-red-50 text-red-500 border-red-200',
};

function statusLabel(s: string) {
  const map: Record<string, string> = {
    draft: 'Sent to Hasi',
    invited: 'Provider Invited',
    accepted: 'Accepted',
    inspection_scheduled: 'Inspection Scheduled',
    inspection_done: 'Inspected',
    quoted: 'Quote Sent',
    quote_accepted: 'Quote Accepted',
    quote_declined: 'Quote Declined',
    in_progress: 'In Progress',
    provider_marked_complete: 'Awaiting Review',
    changes_requested: 'Changes Requested',
    admin_approved: 'Approved',
    ready_for_invoice: 'Ready to Invoice',
    invoiced: 'Invoiced',
    completed: 'Completed',
    cancelled: 'Cancelled',
  };
  return map[s] ?? s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

const PRIORITY_BADGE: Record<string, string> = {
  urgent: 'bg-red-100 text-red-800 border-red-200 font-bold',
  high: 'bg-orange-100 text-orange-800 border-orange-200 font-semibold',
  normal: 'bg-slate-100 text-slate-700 border-slate-200 font-medium',
  low: 'bg-blue-50 text-blue-700 border-blue-200 font-medium',
};

// Client-side filtering sets for tab groups
const OPEN_STATUSES = new Set(['draft', 'quoted', 'quote_declined', 'changes_requested']);
const WAITING_STATUSES = new Set(['invited']);
const SCHEDULED_STATUSES = new Set(['accepted', 'inspection_scheduled', 'inspection_done', 'quote_accepted']);
const IN_PROGRESS_STATUSES = new Set(['in_progress', 'provider_marked_complete']);
const COMPLETED_STATUSES = new Set(['admin_approved', 'ready_for_invoice', 'invoiced', 'completed']);

const TAB_FILTERS = [
  { label: 'All Requests', value: '' },
  { label: 'Open / Triage', value: 'open' },
  { label: 'Waiting for Provider', value: 'waiting' },
  { label: 'Scheduled', value: 'scheduled' },
  { label: 'In Progress', value: 'in_progress' },
  { label: 'Completed', value: 'completed' },
] as const;

type TabValue = '' | 'open' | 'waiting' | 'scheduled' | 'in_progress' | 'completed';

const PAGE_SIZE = 50;
const STATUSES_BY_TAB: Record<Exclude<TabValue, ''>, Set<string>> = {
  open: OPEN_STATUSES,
  waiting: WAITING_STATUSES,
  scheduled: SCHEDULED_STATUSES,
  in_progress: IN_PROGRESS_STATUSES,
  completed: COMPLETED_STATUSES,
};

export default function OrgRequestsPage() {
  const { token, logout } = useOrgAuth();
  const searchStr = useSearch();

  // Use tab or propertyName from query param if available
  const searchParams = new URLSearchParams(searchStr);
  const initialTab = (searchParams.get('tab') ?? '') as TabValue;
  const initialProperty = searchParams.get('propertyName') ?? '';

  const [tab, setTab] = useState<TabValue>(
    TAB_FILTERS.some((t) => t.value === initialTab) ? initialTab : '',
  );
  const [q, setQ] = useState(initialProperty);
  const [priorityFilter, setPriorityFilter] = useState<string>('all');

  const [allAssignments, setAllAssignments] = useState<OrgAssignment[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(false);

  const pageRef = useRef(1);
  const authHeaders = { Authorization: `Bearer ${token}` };

  const fetchAssignments = useCallback(
    async (reset = false) => {
      if (reset) {
        pageRef.current = 1;
        setLoading(true);
      } else {
        setLoadingMore(true);
      }
      setError(false);

      const reqPage = pageRef.current;

      try {
        const qs = new URLSearchParams({ limit: String(PAGE_SIZE), page: String(reqPage) });
        if (q.trim()) qs.set('search', q.trim());
        if (tab) qs.set('status', Array.from(STATUSES_BY_TAB[tab]).join(','));

        const res = await fetch(`${API}/api/org/assignments?${qs}`, {
          headers: authHeaders,
        });

        if (res.status === 401 || res.status === 403) {
          logout();
          return;
        }
        if (!res.ok) {
          setError(true);
          return;
        }

        const data = (await res.json()) as OrgAssignment[];
        const list = Array.isArray(data) ? data : [];

        setAllAssignments((prev) => (reset ? list : [...prev, ...list]));
        setHasMore(list.length === PAGE_SIZE);
        pageRef.current = reqPage + 1;
      } catch {
        setError(true);
      } finally {
        if (reset) setLoading(false);
        else setLoadingMore(false);
      }
    },
    [q, tab, token, logout],
  );

  useEffect(() => {
    void fetchAssignments(true);
  }, [fetchAssignments]);

  const filtered = priorityFilter === 'all'
    ? allAssignments
    : allAssignments.filter((a) => a.priority === priorityFilter);

  return (
    <OrgLayout title="Requests">
      <div className="space-y-6">
        {/* Header Bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200/80">
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-[#062B4F]">
              Service Requests
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
              Track maintenance briefs, dispatch confirmations, and verified completion proof.
            </p>
          </div>
          <Link href="/org/requests/new">
            <Button
              className="gap-2 font-bold shadow-xs text-white"
              style={{ background: '#10A6A6' }}
            >
              <Plus className="h-4 w-4 stroke-[2.5]" />
              New Service Request
            </Button>
          </Link>
        </div>

        {/* Filter Controls Bar */}
        <div className="space-y-3 bg-white p-3.5 rounded-xl border border-slate-200 shadow-2xs">
          {/* Status tabs */}
          <div className="flex gap-1.5 overflow-x-auto pb-1 scrollbar-none">
            {TAB_FILTERS.map((t) => {
              const active = tab === t.value;
              return (
                <button
                  key={t.value}
                  onClick={() => setTab(t.value as TabValue)}
                  className={`shrink-0 px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all border ${
                    active
                      ? 'bg-primary text-primary-foreground border-primary shadow-xs'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  {t.label}
                </button>
              );
            })}
          </div>

          {/* Search & Priority Controls */}
          <div className="flex flex-col sm:flex-row items-center gap-2.5 pt-1">
            <div className="relative flex-1 w-full">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search by title, assignment number (#HD-...), or property name..."
                className="pl-9 h-9.5 text-xs sm:text-sm bg-slate-50 border-slate-200"
              />
            </div>

            {/* Priority Selector */}
            <div className="flex items-center gap-2 w-full sm:w-auto">
              <select
                value={priorityFilter}
                onChange={(e) => setPriorityFilter(e.target.value)}
                className="h-9.5 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-700 w-full sm:w-auto"
                aria-label="Filter by priority"
              >
                <option value="all">All Priorities</option>
                <option value="urgent">Urgent Priority</option>
                <option value="high">High Priority</option>
                <option value="normal">Normal Priority</option>
                <option value="low">Low Priority</option>
              </select>
            </div>
          </div>
        </div>

        {/* Requests List */}
        {loading ? (
          <div className="flex flex-col items-center justify-center py-24">
            <Loader2 className="h-7 w-7 animate-spin" style={{ color: '#10A6A6' }} />
            <p className="text-xs text-muted-foreground mt-2 font-medium">Loading requests…</p>
          </div>
        ) : error ? (
          <Card className="border-dashed bg-white">
            <CardContent className="py-12 text-center flex flex-col items-center">
              <AlertCircle className="h-10 w-10 text-muted-foreground/40 mb-3" />
              <p className="font-bold text-base text-foreground mb-1">Failed to load requests</p>
              <p className="text-sm text-muted-foreground mb-4">
                Please check your network connection and try again.
              </p>
              <Button
                variant="outline"
                onClick={() => void fetchAssignments(true)}
                className="gap-2 text-xs font-bold"
              >
                <RefreshCcw className="h-4 w-4" /> Retry
              </Button>
            </CardContent>
          </Card>
        ) : filtered.length === 0 ? (
          <Card className="border-dashed bg-white">
            <CardContent className="py-16 text-center">
              <Building2 className="h-9 w-9 mx-auto text-muted-foreground/40 mb-3" />
              <h3 className="font-bold text-base text-slate-800 mb-1">No service requests found</h3>
              <p className="text-xs text-muted-foreground mb-5 max-w-sm mx-auto">
                {tab || q || priorityFilter !== 'all'
                  ? 'No assignments match the selected filters. Try clearing your search.'
                  : 'Report your first problem and Hasi sends a checked provider.'}
              </p>
              <Link href="/org/requests/new">
                <Button
                  className="font-bold text-white shadow-xs"
                  style={{ background: '#10A6A6' }}
                >
                  <Plus className="h-4 w-4 mr-1.5" /> Submit New Request
                </Button>
              </Link>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-3">
            <div className="text-xs font-bold text-slate-500 px-1">
              Showing {filtered.length} request{filtered.length !== 1 ? 's' : ''}
              {tab ? ` in ${TAB_FILTERS.find((t) => t.value === tab)?.label}` : ''}
            </div>

            <div className="space-y-2.5">
              {filtered.map((a) => (
                <Link key={a.id} href={`/org/requests/${a.id}`}>
                  <Card className="border border-slate-200 hover:border-primary/40 hover:shadow-xs transition-all cursor-pointer bg-white">
                    <CardContent className="p-4 sm:p-5">
                      <div className="flex items-start justify-between gap-4">
                        <div className="min-w-0 flex-1 space-y-1.5">
                          {/* Metadata Badges Strip */}
                          <div className="flex items-center gap-2 flex-wrap">
                            {a.assignmentNumber && (
                              <span className="font-mono text-xs font-bold text-slate-700 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                                {a.assignmentNumber}
                              </span>
                            )}
                            {a.propertyName && (
                              <span className="text-xs font-bold text-slate-800 flex items-center gap-1">
                                <Building2 className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                                {a.propertyName}
                              </span>
                            )}
                            {a.categoryName && (
                              <span className="text-[10px] font-semibold text-slate-600 bg-slate-50 px-2 py-0.5 rounded border">
                                {a.categoryName}
                              </span>
                            )}
                            {a.priority && a.priority !== 'normal' && (
                              <span
                                className={`text-[10px] px-2 py-0.5 rounded uppercase tracking-wider border ${
                                  PRIORITY_BADGE[a.priority] ?? ''
                                }`}
                              >
                                {a.priority}
                              </span>
                            )}
                          </div>

                          {/* Title */}
                          <h3 className="text-base font-bold text-[#062B4F] leading-snug">
                            {a.title}
                          </h3>

                          {/* Date & Scheduling Info */}
                          <div className="flex items-center gap-4 text-xs text-slate-500 flex-wrap pt-0.5">
                            {a.appointmentDatetime ? (
                              <span className="flex items-center gap-1 font-semibold text-slate-800 bg-amber-50 px-2 py-0.5 rounded border border-amber-200/60">
                                <Calendar className="h-3.5 w-3.5 text-amber-700" />
                                Scheduled: {format(new Date(a.appointmentDatetime), 'MMM d, yyyy · h:mm a')}
                              </span>
                            ) : (
                              <span className="flex items-center gap-1">
                                <Clock className="h-3.5 w-3.5 text-slate-400" />
                                Submitted {format(new Date(a.createdAt), 'MMM d, yyyy')}
                              </span>
                            )}

                            {a.requestedCompletionDate && (
                              <span>
                                Target completion: {format(calendarDate(a.requestedCompletionDate), 'MMM d, yyyy')}
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Status Badge & Arrow */}
                        <div className="flex flex-col items-end justify-between self-stretch gap-3 shrink-0">
                          <span
                            className={`inline-flex items-center px-2.5 py-1 rounded-md text-[11px] font-bold uppercase tracking-wider border whitespace-nowrap ${
                              STATUS_COLORS[a.status] ?? 'bg-gray-50 text-gray-700 border-gray-200'
                            }`}
                          >
                            {statusLabel(a.status)}
                          </span>
                          <ChevronRight className="h-4 w-4 text-slate-400" />
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                </Link>
              ))}
            </div>

            {hasMore && (
              <div className="mt-6 text-center">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={loadingMore}
                  onClick={() => void fetchAssignments(false)}
                  className="font-bold text-xs"
                >
                  {loadingMore ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />
                      Loading…
                    </>
                  ) : (
                    'Load older requests'
                  )}
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
    </OrgLayout>
  );
}


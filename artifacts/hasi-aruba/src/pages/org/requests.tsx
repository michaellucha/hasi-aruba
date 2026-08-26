/**
 * /org/requests — paginated list of org assignments.
 *
 * API: GET /api/org/assignments → OrgAssignment[] (flat array, page/limit, single status filter)
 */
import { useState, useEffect, useCallback, useRef } from 'react';
import { Link, useSearch } from 'wouter';
import { OrgLayout } from '@/components/org/org-layout';
import { useOrgAuth } from '@/contexts/org-auth-context';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Loader2, Plus, Search, Clock, Building2, ChevronRight, RefreshCcw, AlertCircle } from 'lucide-react';
import { format } from 'date-fns';

const API = import.meta.env.BASE_URL.replace(/\/$/, '');

/** Shape returned by toOrgSafeAssignment */
interface OrgAssignment {
  id: string;
  assignmentNumber: string | null;
  title: string;
  status: string;
  propertyName: string | null;
  priority: string | null;
  createdAt: string;
  requestedCompletionDate: string | null;
}

const STATUS_COLORS: Record<string, string> = {
  draft: 'bg-gray-50 text-gray-600 border-gray-200',
  invited: 'bg-blue-50 text-blue-700 border-blue-200',
  accepted: 'bg-purple-50 text-purple-700 border-purple-200',
  inspection_scheduled: 'bg-yellow-50 text-yellow-700 border-yellow-200',
  inspection_done: 'bg-yellow-50 text-yellow-700 border-yellow-200',
  quoted: 'bg-orange-50 text-orange-800 border-orange-200',
  quote_accepted: 'bg-teal-50 text-teal-700 border-teal-200',
  quote_declined: 'bg-red-50 text-red-700 border-red-200',
  in_progress: 'bg-blue-50 text-blue-700 border-blue-200',
  provider_marked_complete: 'bg-teal-50 text-teal-700 border-teal-200',
  changes_requested: 'bg-orange-50 text-orange-700 border-orange-200',
  admin_approved: 'bg-green-50 text-green-700 border-green-200',
  ready_for_invoice: 'bg-green-50 text-green-700 border-green-200',
  invoiced: 'bg-green-50 text-green-700 border-green-200',
  completed: 'bg-gray-50 text-gray-500 border-gray-200',
  cancelled: 'bg-red-50 text-red-500 border-red-200',
};

function statusLabel(s: string) {
  const map: Record<string, string> = {
    draft: 'Draft', invited: 'Invited', accepted: 'Accepted',
    inspection_scheduled: 'Inspection Scheduled', inspection_done: 'Inspected',
    quoted: 'Quote Sent', quote_accepted: 'Quote Accepted', quote_declined: 'Quote Declined',
    in_progress: 'In Progress', provider_marked_complete: 'Awaiting Review',
    changes_requested: 'Changes Requested', admin_approved: 'Approved',
    ready_for_invoice: 'Ready to Invoice', invoiced: 'Invoiced',
    completed: 'Completed', cancelled: 'Cancelled',
  };
  return map[s] ?? s.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

const PRIORITY_BADGE: Record<string, string> = {
  urgent: 'bg-red-100 text-red-700',
  high: 'bg-orange-100 text-orange-700',
  normal: 'bg-gray-100 text-gray-600',
  low: 'bg-blue-50 text-blue-600',
};

// Client-side filtering sets for tab groups
const OPEN_STATUSES = new Set(['draft', 'quoted', 'quote_declined', 'changes_requested']);
const WAITING_STATUSES = new Set(['invited']);
const SCHEDULED_STATUSES = new Set(['accepted', 'inspection_scheduled', 'inspection_done', 'quote_accepted']);
const IN_PROGRESS_STATUSES = new Set(['in_progress', 'provider_marked_complete']);
const COMPLETED_STATUSES = new Set(['admin_approved', 'ready_for_invoice', 'invoiced', 'completed']);

const TAB_FILTERS = [
  { label: 'All', value: '' },
  { label: 'Open', value: 'open' },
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

  // Use tab from query param if available
  const initialTab = new URLSearchParams(searchStr).get('tab') as TabValue;
  const [tab, setTab] = useState<TabValue>(TAB_FILTERS.some(t => t.value === initialTab) ? initialTab : '');
  const [q, setQ] = useState('');

  const [allAssignments, setAllAssignments] = useState<OrgAssignment[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(false);

  // Use a ref to track the current page; avoids stale-closure bugs in useCallback.
  const pageRef = useRef(1);

  const authHeaders = { Authorization: `Bearer ${token}` };

  const fetchAssignments = useCallback(async (reset = false) => {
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

      const data = await res.json() as OrgAssignment[];
      const list = Array.isArray(data) ? data : [];

      setAllAssignments(prev => reset ? list : [...prev, ...list]);
      setHasMore(list.length === PAGE_SIZE);

      // Advance the page cursor only after a successful fetch
      pageRef.current = reqPage + 1;
    } catch (e) {
      setError(true);
    } finally {
      if (reset) setLoading(false);
      else setLoadingMore(false);
    }
  }, [q, tab, token, logout]); // eslint-disable-line react-hooks/exhaustive-deps

  // Reset and reload whenever search or status group changes.
  useEffect(() => { void fetchAssignments(true); }, [fetchAssignments]);

  const filtered = allAssignments;

  return (
    <OrgLayout title="Requests">
      <div className="container mx-auto px-4 sm:px-6 max-w-3xl py-6">
        <div className="flex items-center justify-between mb-5">
          <h1 className="font-display text-xl font-bold text-foreground">Requests</h1>
          <Link href="/org/requests/new">
            <Button className="gap-2">
              <Plus className="h-4 w-4" />
              <span className="hidden sm:inline">New Request</span>
            </Button>
          </Link>
        </div>

        {/* Filter bar */}
        <div className="flex flex-col gap-3 mb-6">
          {/* Status tabs */}
          <div className="flex gap-2 overflow-x-auto pb-2 -mx-1 px-1 snap-x scrollbar-none">
            {TAB_FILTERS.map(t => (
              <button
                key={t.value}
                onClick={() => setTab(t.value as TabValue)}
                className={`snap-start shrink-0 px-4 py-2 rounded-full text-sm font-medium transition-colors border ${
                  tab === t.value
                    ? 'bg-primary text-primary-foreground border-primary'
                    : 'bg-background text-muted-foreground border-border hover:bg-muted'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* Search */}
          <div className="relative">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              value={q}
              onChange={e => setQ(e.target.value)}
              placeholder="Search by title, number, or property..."
              className="pl-9 h-10 bg-white"
            />
          </div>
        </div>

        {loading ? (
          <div className="flex justify-center py-16">
            <Loader2 className="h-7 w-7 animate-spin text-primary" />
          </div>
        ) : error ? (
           <Card className="border-dashed">
             <CardContent className="py-12 text-center flex flex-col items-center">
               <AlertCircle className="h-10 w-10 text-muted-foreground/40 mb-3" />
               <p className="font-medium mb-1 text-foreground">Failed to load requests</p>
               <p className="text-sm text-muted-foreground mb-4">
                 Please check your connection and try again.
               </p>
               <Button variant="outline" onClick={() => void fetchAssignments(true)} className="gap-2">
                 <RefreshCcw className="h-4 w-4" /> Retry
               </Button>
             </CardContent>
           </Card>
        ) : filtered.length === 0 ? (
          <Card className="border-dashed bg-muted/10">
            <CardContent className="py-12 text-center">
              <Building2 className="h-8 w-8 mx-auto text-muted-foreground/50 mb-3" />
              <p className="font-medium mb-1 text-foreground">No requests found</p>
              <p className="text-sm text-muted-foreground mb-4">
                {tab || q ? 'Try adjusting your filters' : 'Submit your first service request to get started'}
              </p>
              {!tab && !q && (
                <Link href="/org/requests/new">
                  <Button>New request</Button>
                </Link>
              )}
            </CardContent>
          </Card>
        ) : (
          <>
            <div className="text-xs font-medium text-muted-foreground mb-3">
              {filtered.length} request{filtered.length !== 1 ? 's' : ''} {tab ? `in ${TAB_FILTERS.find(t=>t.value===tab)?.label}` : ''}
            </div>
            <div className="space-y-3">
              {filtered.map(a => (
                <Link key={a.id} href={`/org/requests/${a.id}`}>
                  <Card className="hover:shadow-sm transition-all cursor-pointer border hover:border-primary/30">
                    <CardContent className="p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap mb-1.5">
                            {a.assignmentNumber && (
                              <span className="font-mono text-[11px] font-semibold text-muted-foreground bg-muted px-1.5 py-0.5 rounded">
                                {a.assignmentNumber}
                              </span>
                            )}
                            {a.propertyName && (
                              <span className="text-xs text-muted-foreground truncate">
                                {a.propertyName}
                              </span>
                            )}
                            {a.priority && a.priority !== 'normal' && (
                              <span className={`text-[10px] font-bold px-2 py-0.5 rounded uppercase tracking-wider ${PRIORITY_BADGE[a.priority] ?? ''}`}>
                                {a.priority}
                              </span>
                            )}
                          </div>
                          <p className="text-[15px] font-semibold text-foreground truncate leading-tight">{a.title}</p>
                          <div className="flex items-center gap-2 text-[11px] text-muted-foreground mt-2">
                            <span className="flex items-center gap-1">
                              <Clock className="h-3 w-3" />
                              {format(new Date(a.createdAt), 'MMM d, yyyy')}
                            </span>
                          </div>
                        </div>
                        <div className="flex flex-col items-end justify-between self-stretch gap-2 shrink-0">
                          <span className={`inline-flex items-center px-2 py-1 rounded-md text-[10px] font-semibold uppercase tracking-wider border whitespace-nowrap ${STATUS_COLORS[a.status] ?? 'bg-gray-50 text-gray-600 border-gray-200'}`}>
                            {statusLabel(a.status)}
                          </span>
                          <ChevronRight className="h-4 w-4 text-muted-foreground" />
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
                >
                  {loadingMore ? (
                    <><Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />Loading...</>
                  ) : (
                    'Load older requests'
                  )}
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </OrgLayout>
  );
}

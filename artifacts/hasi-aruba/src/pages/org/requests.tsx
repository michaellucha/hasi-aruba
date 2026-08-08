/**
 * /org/requests — paginated list of org assignments.
 *
 * API: GET /api/org/assignments → OrgAssignment[] (flat array, page/limit, single status filter)
 */
import { useState, useEffect, useCallback, useRef } from 'react';
import { Link } from 'wouter';
import { OrgLayout } from '@/components/org/org-layout';
import { useOrgAuth } from '@/contexts/org-auth-context';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Loader2, Plus, Search, Clock, Building2, ChevronRight } from 'lucide-react';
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
const ACTIVE_STATUSES = new Set([
  'invited', 'accepted', 'inspection_scheduled', 'inspection_done',
  'quoted', 'quote_accepted', 'in_progress', 'provider_marked_complete',
  'changes_requested', 'admin_approved', 'ready_for_invoice', 'invoiced',
]);
const PENDING_STATUSES = new Set(['quoted', 'quote_declined', 'changes_requested']);
const COMPLETED_STATUSES = new Set(['admin_approved', 'ready_for_invoice', 'invoiced', 'completed']);

const TAB_FILTERS = [
  { label: 'All', value: '' },
  { label: 'Active', value: 'active' },
  { label: 'Needs action', value: 'pending' },
  { label: 'Completed', value: 'completed' },
  { label: 'Cancelled', value: 'cancelled' },
] as const;

type TabValue = '' | 'active' | 'pending' | 'completed' | 'cancelled';

const PAGE_SIZE = 50;

export default function OrgRequestsPage() {
  const { token } = useOrgAuth();
  const [tab, setTab] = useState<TabValue>('');
  const [q, setQ] = useState('');
  const [allAssignments, setAllAssignments] = useState<OrgAssignment[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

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

    const reqPage = pageRef.current;

    try {
      const qs = new URLSearchParams({ limit: String(PAGE_SIZE), page: String(reqPage) });
      if (q.trim()) qs.set('search', q.trim());
      // For the 'cancelled' tab, pass status directly to the API
      if (tab === 'cancelled') qs.set('status', 'cancelled');

      const res = await fetch(`${API}/api/org/assignments?${qs}`, {
        headers: authHeaders,
      });
      if (!res.ok) return;
      const data = await res.json() as OrgAssignment[];
      const list = Array.isArray(data) ? data : [];

      setAllAssignments(prev => reset ? list : [...prev, ...list]);
      setHasMore(list.length === PAGE_SIZE);

      // Advance the page cursor only after a successful fetch
      pageRef.current = reqPage + 1;
    } finally {
      if (reset) setLoading(false);
      else setLoadingMore(false);
    }
  }, [q, tab, token]); // eslint-disable-line react-hooks/exhaustive-deps

  // Reset and reload whenever filters change
  useEffect(() => { void fetchAssignments(true); }, [fetchAssignments]);

  // Apply client-side tab filtering (groups that span multiple API status values)
  const filtered = allAssignments.filter(a => {
    if (tab === 'active') return ACTIVE_STATUSES.has(a.status);
    if (tab === 'pending') return PENDING_STATUSES.has(a.status);
    if (tab === 'completed') return COMPLETED_STATUSES.has(a.status);
    // 'cancelled' and 'all' are handled by the server or no filter
    return true;
  });

  return (
    <OrgLayout title="Requests">
      <div className="container mx-auto px-4 sm:px-6 max-w-3xl py-6">
        <div className="flex items-center justify-between mb-5">
          <h1 className="font-display text-xl font-bold" style={{ color: '#062B4F' }}>Requests</h1>
          <Link href="/org/requests/new">
            <Button className="gap-1.5" style={{ background: '#10A6A6' }}>
              <Plus className="h-4 w-4" />
              <span className="hidden sm:inline">New request</span>
            </Button>
          </Link>
        </div>

        {/* Filter bar */}
        <div className="flex flex-col gap-2 mb-4">
          {/* Status tabs */}
          <div className="flex gap-1 overflow-x-auto pb-1 -mx-1 px-1">
            {TAB_FILTERS.map(t => (
              <button
                key={t.value}
                onClick={() => setTab(t.value as TabValue)}
                className={`shrink-0 px-3 py-1.5 rounded-full text-sm font-medium transition-colors ${
                  tab === t.value ? 'text-white' : 'bg-muted text-muted-foreground hover:text-foreground'
                }`}
                style={tab === t.value ? { background: '#10A6A6' } : {}}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* Search */}
          <div className="relative">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              value={q}
              onChange={e => setQ(e.target.value)}
              placeholder="Search by title, number, or description…"
              className="pl-9 h-9 text-sm"
            />
          </div>
        </div>

        {loading ? (
          <div className="flex justify-center py-16">
            <Loader2 className="h-7 w-7 animate-spin" style={{ color: '#10A6A6' }} />
          </div>
        ) : filtered.length === 0 ? (
          <Card className="border-dashed">
            <CardContent className="py-12 text-center">
              <Building2 className="h-8 w-8 mx-auto text-muted-foreground mb-3" />
              <p className="font-medium mb-1">No requests found</p>
              <p className="text-sm text-muted-foreground mb-4">
                {tab || q ? 'Try adjusting your filters' : 'Submit your first service request to get started'}
              </p>
              {!tab && !q && (
                <Link href="/org/requests/new">
                  <Button style={{ background: '#10A6A6' }}>New request</Button>
                </Link>
              )}
            </CardContent>
          </Card>
        ) : (
          <>
            <div className="text-xs text-muted-foreground mb-3">
              {filtered.length} request{filtered.length !== 1 ? 's' : ''}
            </div>
            <div className="space-y-2">
              {filtered.map(a => (
                <Link key={a.id} href={`/org/requests/${a.id}`}>
                  <Card className="hover:shadow-sm transition-shadow cursor-pointer">
                    <CardContent className="p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap mb-1">
                            {a.assignmentNumber && (
                              <span className="font-mono text-xs font-semibold text-muted-foreground">
                                {a.assignmentNumber}
                              </span>
                            )}
                            {a.propertyName && (
                              <span className="text-xs text-muted-foreground truncate">
                                · {a.propertyName}
                              </span>
                            )}
                            {a.priority && a.priority !== 'normal' && (
                              <span className={`text-[10px] font-medium px-1.5 py-0.5 rounded-full ${PRIORITY_BADGE[a.priority] ?? ''}`}>
                                {a.priority}
                              </span>
                            )}
                          </div>
                          <p className="text-sm font-medium truncate">{a.title}</p>
                          <div className="flex items-center gap-1 text-xs text-muted-foreground mt-1.5">
                            <Clock className="h-3 w-3" />
                            {format(new Date(a.createdAt), 'MMM d, yyyy')}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 flex-shrink-0">
                          <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium border whitespace-nowrap ${STATUS_COLORS[a.status] ?? 'bg-gray-50 text-gray-600 border-gray-200'}`}>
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
              <div className="mt-4 text-center">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={loadingMore}
                  onClick={() => void fetchAssignments(false)}
                >
                  {loadingMore ? (
                    <><Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />Loading…</>
                  ) : (
                    'Load more'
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

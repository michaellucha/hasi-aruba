/**
 * /org — Property Operations dashboard home.
 *
 * API shapes (actual):
 *   GET /api/org/assignments   → OrgAssignment[]  (flat array, page/limit)
 */
import {
  Component,
  useState,
  useEffect,
  useCallback,
  useRef,
  type ErrorInfo,
  type ReactNode,
} from 'react';
import { Link } from 'wouter';
import { OrgLayout } from '@/components/org/org-layout';
import { useOrgAuth } from '@/contexts/org-auth-context';
import {
  normalizeOrgMe,
  normalizeOrgSummary,
  type OrgMe,
  type OrgAssignment,
  type OrgAssignmentSummary,
} from '@/lib/org-dashboard-data';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import {
  Loader2, ClipboardList, Plus, Star,
  Clock, Zap, AlertCircle, Building2, UserCircle, RefreshCcw
} from 'lucide-react';
import { format } from 'date-fns';

const API = import.meta.env.BASE_URL.replace(/\/$/, '');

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

class OrgDashboardErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Organization dashboard render failed', error, info);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <OrgLayout title="Dashboard">
        <div className="container mx-auto px-4 sm:px-6 max-w-3xl py-6">
          <div className="flex flex-col items-center justify-center py-24 text-center">
            <AlertCircle className="h-10 w-10 text-muted-foreground/40 mb-4" />
            <p className="font-medium text-foreground">Failed to load dashboard</p>
            <p className="text-sm text-muted-foreground mb-4">
              Please try again, or continue to your requests.
            </p>
            <div className="flex flex-col sm:flex-row gap-2">
              <Button
                onClick={() => this.setState({ error: null })}
                variant="outline"
                className="gap-2"
              >
                <RefreshCcw className="h-4 w-4" /> Retry
              </Button>
              <Link href="/org/requests">
                <Button>View requests</Button>
              </Link>
            </div>
          </div>
        </div>
      </OrgLayout>
    );
  }
}

function OrgHomeContent() {
  const { token, logout } = useOrgAuth();
  const [me, setMe] = useState<OrgMe | null>(null);
  const [summary, setSummary] = useState<OrgAssignmentSummary | null>(null);
  const [propertyOperations, setPropertyOperations] = useState<Array<{
    id: string;
    name: string;
    operations?: { status: string; statusLabel: string; isStale: boolean } | null;
    urgentMaintenanceCount?: number;
  }>>([]);
  const [reviewSummary, setReviewSummary] = useState<{
    averageRating: number | null;
    total: number;
    needsAttention: number;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const requestIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const loadData = useCallback(async () => {
    if (!token) return;
    const requestId = ++requestIdRef.current;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setError(false);

    try {
      const requestInit: RequestInit = {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
        cache: 'no-store',
        signal: controller.signal,
      };
      const [meRes, summaryRes, propertiesRes, reviewsRes] = await Promise.all([
        fetch(`${API}/api/org/me`, requestInit),
        fetch(`${API}/api/org/assignments/summary`, requestInit),
        fetch(`${API}/api/org/properties`, requestInit),
        fetch(`${API}/api/org/reviews?filter=all`, requestInit),
      ]);

      if ([meRes.status, summaryRes.status].some((status) => status === 401 || status === 403)) {
        logout();
        return;
      }
      if (!meRes.ok || !summaryRes.ok) throw new Error('Failed to load dashboard');

      const [rawMe, rawSummary] = await Promise.all([meRes.json(), summaryRes.json()]);
      const meData = normalizeOrgMe(rawMe);
      const summaryData = normalizeOrgSummary(rawSummary);
      if (!meData || !summaryData) throw new Error('Invalid dashboard response');
      if (requestId !== requestIdRef.current) return;

      setMe(meData);
      setSummary(summaryData);
      if (propertiesRes.ok) {
        const rawProperties = await propertiesRes.json().catch(() => []);
        setPropertyOperations(Array.isArray(rawProperties) ? rawProperties : []);
      }
      if (reviewsRes.ok) {
        const rawReviews = await reviewsRes.json().catch(() => null) as {
          summary?: { averageRating: number | null; total: number; needsAttention: number };
        } | null;
        setReviewSummary(rawReviews?.summary ?? null);
      }
    } catch (loadError) {
      if (loadError instanceof DOMException && loadError.name === 'AbortError') return;
      if (requestId === requestIdRef.current) setError(true);
    } finally {
      if (requestId === requestIdRef.current) setLoading(false);
    }
  }, [token, logout]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    void loadData();
    return () => abortRef.current?.abort();
  }, [loadData]);

  const openCount = summary?.counts?.open ?? 0;
  const waitingCount = summary?.counts?.waiting ?? 0;
  const scheduledCount = summary?.counts?.scheduled ?? 0;
  const inProgressCount = summary?.counts?.inProgress ?? 0;
  const completedCount = summary?.counts?.completed ?? 0;
  const recentAssignments = Array.isArray(summary?.recentlyCompleted)
    ? summary.recentlyCompleted
    : [];
  const firstName = me?.name?.split(' ')[0] ?? 'there';
  const attentionProperties = propertyOperations.filter(property =>
    ['guest_in_house', 'check_in_today', 'check_out_today', 'turnover_today'].includes(property.operations?.status ?? '')
    || (property.urgentMaintenanceCount ?? 0) > 0);

  return (
    <OrgLayout title="Dashboard" orgName={me?.orgName ?? undefined}>
      <div className="container mx-auto px-4 sm:px-6 max-w-3xl py-6">
        {loading ? (
          <div className="flex items-center justify-center py-24">
            <Loader2 className="h-7 w-7 animate-spin text-primary" />
          </div>
        ) : error ? (
          <div className="flex flex-col items-center justify-center py-24 text-center">
            <AlertCircle className="h-10 w-10 text-muted-foreground/40 mb-4" />
            <p className="font-medium text-foreground">Failed to load dashboard</p>
            <p className="text-sm text-muted-foreground mb-4">Please check your connection and try again.</p>
            <Button onClick={loadData} variant="outline" className="gap-2">
              <RefreshCcw className="h-4 w-4" /> Retry
            </Button>
          </div>
        ) : (
          <div className="space-y-6">
            {/* Greeting */}
            <div className="flex items-center justify-between">
              <div>
                <h1 className="font-display text-2xl font-bold text-foreground">
                  Hi, {firstName}.
                </h1>
                {me?.orgName && (
                  <p className="text-sm text-muted-foreground mt-0.5">{me.orgName}</p>
                )}
              </div>
            </div>

            {/* Quick Actions */}
            <div className="grid grid-cols-2 gap-3">
              <Link href="/org/requests/new">
                <Button className="w-full gap-2 h-11" variant="default">
                  <Plus className="h-4 w-4" />
                  Create Request
                </Button>
              </Link>
              <Link href="/org/requests">
                <Button className="w-full gap-2 h-11" variant="outline">
                  <ClipboardList className="h-4 w-4" />
                  View All Requests
                </Button>
              </Link>
            </div>

            {reviewSummary && reviewSummary.total > 0 && (
              <Link href="/org/reviews">
                <Card className="hover:shadow-sm transition-shadow">
                  <CardContent className="p-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 min-w-0">
                      <Star className="h-4 w-4 text-amber-500 fill-amber-500 shrink-0" />
                      <p className="text-sm font-medium">
                        {reviewSummary.averageRating?.toFixed(1) ?? '—'} average from {reviewSummary.total} guest reviews
                      </p>
                    </div>
                    {reviewSummary.needsAttention > 0 && (
                      <span className="shrink-0 text-[10px] font-semibold px-2 py-1 rounded-full bg-amber-50 text-amber-700">
                        {reviewSummary.needsAttention} need attention
                      </span>
                    )}
                  </CardContent>
                </Card>
              </Link>
            )}

            {attentionProperties.length > 0 && (
              <section>
                <div className="flex items-center justify-between mb-3">
                  <h2 className="font-semibold text-base text-foreground">Today at your properties</h2>
                  <Link href="/org/properties" className="text-xs font-medium text-primary">View all</Link>
                </div>
                <div className="space-y-2">
                  {attentionProperties.slice(0, 4).map(property => (
                    <Link key={property.id} href={`/org/properties/${property.id}`}>
                      <Card className="hover:shadow-sm transition-shadow">
                        <CardContent className="p-3 flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-sm font-medium truncate">{property.name}</p>
                            <p className="text-xs text-muted-foreground">{property.operations?.statusLabel ?? 'Operational status unavailable'}</p>
                          </div>
                          {(property.urgentMaintenanceCount ?? 0) > 0 && (
                            <span className="shrink-0 text-[10px] font-semibold px-2 py-1 rounded-full bg-red-50 text-red-700">
                              {property.urgentMaintenanceCount} urgent
                            </span>
                          )}
                        </CardContent>
                      </Card>
                    </Link>
                  ))}
                </div>
              </section>
            )}

            {/* Summary cards */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <Link href="/org/requests?tab=open">
                <Card className="hover:shadow-sm transition-shadow cursor-pointer h-full">
                  <CardContent className="p-4 flex flex-col items-center justify-center text-center h-full">
                    <div className="text-2xl font-bold text-orange-600">{openCount}</div>
                    <div className="text-xs text-muted-foreground mt-1 flex items-center justify-center gap-1 font-medium">
                      Open
                    </div>
                  </CardContent>
                </Card>
              </Link>
              <Link href="/org/requests?tab=waiting">
                <Card className="hover:shadow-sm transition-shadow cursor-pointer h-full">
                  <CardContent className="p-4 flex flex-col items-center justify-center text-center h-full">
                    <div className="text-2xl font-bold text-blue-600">{waitingCount}</div>
                    <div className="text-xs text-muted-foreground mt-1 flex flex-col items-center justify-center gap-1 font-medium">
                      <span>Waiting for</span>
                      <span>Provider</span>
                    </div>
                  </CardContent>
                </Card>
              </Link>
              <Link href="/org/requests?tab=scheduled">
                <Card className="hover:shadow-sm transition-shadow cursor-pointer h-full">
                  <CardContent className="p-4 flex flex-col items-center justify-center text-center h-full">
                    <div className="text-2xl font-bold text-yellow-600">{scheduledCount}</div>
                    <div className="text-xs text-muted-foreground mt-1 flex items-center justify-center gap-1 font-medium">
                      Scheduled
                    </div>
                  </CardContent>
                </Card>
              </Link>
              <Link href="/org/requests?tab=in_progress">
                <Card className="hover:shadow-sm transition-shadow cursor-pointer h-full">
                  <CardContent className="p-4 flex flex-col items-center justify-center text-center h-full">
                    <div className="text-2xl font-bold text-teal-600">{inProgressCount}</div>
                    <div className="text-xs text-muted-foreground mt-1 flex items-center justify-center gap-1 font-medium">
                      In Progress
                    </div>
                  </CardContent>
                </Card>
              </Link>
              <Link href="/org/requests?tab=completed" className="col-span-2 sm:col-span-1">
                <Card className="hover:shadow-sm transition-shadow cursor-pointer h-full">
                  <CardContent className="p-4 flex flex-col items-center justify-center text-center h-full bg-muted/20">
                    <div className="text-2xl font-bold text-muted-foreground">{completedCount}</div>
                    <div className="text-xs text-muted-foreground mt-1 flex items-center justify-center gap-1 font-medium">
                      Completed
                    </div>
                  </CardContent>
                </Card>
              </Link>
            </div>

            {/* Recent requests */}
            <section>
              <div className="flex items-center justify-between mb-3">
                <h2 className="font-semibold text-base text-foreground">
                   Recently Completed
                </h2>
              </div>

              {recentAssignments.length === 0 ? (
                <Card className="border-dashed">
                  <CardContent className="py-10 text-center">
                    <Building2 className="h-8 w-8 mx-auto text-muted-foreground/50 mb-3" />
                     <p className="text-sm font-medium text-foreground">No completed requests yet</p>
                     <p className="text-xs text-muted-foreground mt-1">Completed work will appear here.</p>
                  </CardContent>
                </Card>
              ) : (
                <div className="space-y-2">
                  {recentAssignments.map(a => (
                    <Link key={a.id} href={`/org/requests/${a.id}`}>
                      <Card className="hover:shadow-sm transition-shadow cursor-pointer">
                        <CardContent className="p-4 flex items-center justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap mb-1">
                              {a.assignmentNumber && (
                                <span className="font-mono text-[11px] font-medium text-muted-foreground bg-muted px-1.5 py-0.5 rounded">
                                  {a.assignmentNumber}
                                </span>
                              )}
                              {a.propertyName && (
                                <span className="text-xs text-muted-foreground truncate">
                                  {a.propertyName}
                                </span>
                              )}
                            </div>
                            <p className="text-sm font-medium truncate text-foreground">{a.title}</p>
                            <div className="flex items-center gap-1.5 text-xs text-muted-foreground mt-1.5">
                              <Clock className="h-3 w-3" />
                              {format(new Date(a.createdAt), 'MMM d, yyyy')}
                            </div>
                          </div>
                          <div className="flex-shrink-0 flex items-center">
                            <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium border whitespace-nowrap ${STATUS_COLORS[a.status] ?? 'bg-gray-50 text-gray-600 border-gray-200'}`}>
                              {statusLabel(a.status)}
                            </span>
                          </div>
                        </CardContent>
                      </Card>
                    </Link>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    </OrgLayout>
  );
}

export default function OrgHomePage() {
  return (
    <OrgDashboardErrorBoundary>
      <OrgHomeContent />
    </OrgDashboardErrorBoundary>
  );
}

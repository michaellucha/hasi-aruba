/**
 * /org — Property Operations Control Center.
 *
 * Professional command center for organization managers:
 * - Executive KPI overview strip
 * - "Needs Your Attention" actionable triage section
 * - "Today's Operations & Turnover Timeline" synced with Hostfully PMS
 * - Active requests tracker with category & priority indicators
 * - Recently completed work with proof verification links
 * - Property portfolio health matrix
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
import { Link, useLocation } from 'wouter';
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
  Loader2,
  ClipboardList,
  Plus,
  Star,
  Clock,
  AlertCircle,
  AlertTriangle,
  Building2,
  CheckCircle2,
  Calendar,
  ChevronRight,
  RefreshCcw,
  ShieldAlert,
  Wrench,
  MapPin,
  ArrowUpRight,
  Receipt,
  UserCheck,
} from 'lucide-react';
import { format } from 'date-fns';
import { calendarDate } from '@/lib/utils';

const API = import.meta.env.BASE_URL.replace(/\/$/, '');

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

const PMS_STATUS_BADGES: Record<string, { label: string; style: string }> = {
  turnover_today: {
    label: 'Turnover Today',
    style: 'bg-rose-50 text-rose-700 border-rose-200 font-bold',
  },
  check_in_today: {
    label: 'Check-in Today',
    style: 'bg-blue-50 text-blue-700 border-blue-200 font-semibold',
  },
  check_out_today: {
    label: 'Check-out Today',
    style: 'bg-amber-50 text-amber-800 border-amber-200 font-semibold',
  },
  guest_in_house: {
    label: 'Guest In House',
    style: 'bg-purple-50 text-purple-700 border-purple-200 font-semibold',
  },
  vacant: {
    label: 'Vacant / Ready',
    style: 'bg-emerald-50 text-emerald-700 border-emerald-200 font-semibold',
  },
  blocked: {
    label: 'Blocked',
    style: 'bg-gray-100 text-gray-700 border-gray-200 font-medium',
  },
  unknown: {
    label: 'Operational',
    style: 'bg-slate-100 text-slate-700 border-slate-200 font-medium',
  },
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
    ready_for_invoice: 'Ready for Invoice',
    invoiced: 'Invoiced',
    completed: 'Completed',
    cancelled: 'Cancelled',
  };
  return map[s] ?? s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

interface HomeAssignmentItem extends OrgAssignment {
  operations?: {
    status: string;
    statusLabel: string;
    occupancy: string;
    serviceWindow: string | null;
    isStale: boolean;
    source: string;
  } | null;
  guestInHouseAuthorized?: boolean;
}

interface PropertyOpsItem {
  id: string;
  name: string;
  address: string | null;
  mapLink: string | null;
  accessInstructions: string | null;
  isActive: boolean | null;
  openMaintenanceCount: number;
  urgentMaintenanceCount: number;
  operations?: {
    status: string;
    statusLabel: string;
    occupancy: string;
    serviceWindow: string | null;
    nextArrivalDate: string | null;
    nextDepartureDate: string | null;
    lastUpdatedAt: string | null;
    isStale: boolean;
    source: string;
  } | null;
}

interface ReviewSummaryData {
  averageRating: number | null;
  total: number;
  needsAttention: number;
}

interface ReviewItem {
  id: string;
  propertyId: string;
  propertyName: string;
  guestName: string;
  overallRating: number;
  reviewText: string;
  submittedAt: string;
  handledAt: string | null;
  suggestedCategoryId: string | null;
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
        <div className="container mx-auto px-4 sm:px-6 max-w-3xl py-12 text-center">
          <AlertCircle className="h-10 w-10 text-muted-foreground/40 mx-auto mb-4" />
          <h2 className="font-semibold text-lg text-foreground mb-1">Failed to load dashboard</h2>
          <p className="text-sm text-muted-foreground mb-6">
            An unexpected error occurred while loading your operations summary.
          </p>
          <div className="flex justify-center gap-3">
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
      </OrgLayout>
    );
  }
}

function OrgHomeContent() {
  const { token, logout } = useOrgAuth();
  const [, setLocation] = useLocation();

  const [me, setMe] = useState<OrgMe | null>(null);
  const [summary, setSummary] = useState<OrgAssignmentSummary | null>(null);
  const [allAssignments, setAllAssignments] = useState<HomeAssignmentItem[]>([]);
  const [properties, setProperties] = useState<PropertyOpsItem[]>([]);
  const [reviewSummary, setReviewSummary] = useState<ReviewSummaryData | null>(null);
  const [urgentReviews, setUrgentReviews] = useState<ReviewItem[]>([]);
  const [activeRequestTab, setActiveRequestTab] = useState<'all' | 'in_progress' | 'scheduled' | 'waiting'>('all');
  const [authorizingId, setAuthorizingId] = useState<string | null>(null);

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

      const [meRes, summaryRes, assignmentsRes, propertiesRes, reviewsRes] = await Promise.all([
        fetch(`${API}/api/org/me`, requestInit),
        fetch(`${API}/api/org/assignments/summary`, requestInit),
        fetch(`${API}/api/org/assignments?limit=50`, requestInit),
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

      if (assignmentsRes.ok) {
        const rawAssignments = (await assignmentsRes.json().catch(() => [])) as HomeAssignmentItem[];
        setAllAssignments(Array.isArray(rawAssignments) ? rawAssignments : []);
      }

      if (propertiesRes.ok) {
        const rawProperties = (await propertiesRes.json().catch(() => [])) as PropertyOpsItem[];
        setProperties(Array.isArray(rawProperties) ? rawProperties : []);
      }

      if (reviewsRes.ok) {
        const rawReviews = (await reviewsRes.json().catch(() => null)) as {
          summary?: ReviewSummaryData;
          reviews?: ReviewItem[];
        } | null;
        setReviewSummary(rawReviews?.summary ?? null);
        if (Array.isArray(rawReviews?.reviews)) {
          const flagged = rawReviews.reviews.filter(
            (r) => !r.handledAt && r.overallRating <= 3,
          );
          setUrgentReviews(flagged);
        }
      }
    } catch (loadError) {
      if (loadError instanceof DOMException && loadError.name === 'AbortError') return;
      if (requestId === requestIdRef.current) setError(true);
    } finally {
      if (requestId === requestIdRef.current) setLoading(false);
    }
  }, [token, logout]);

  useEffect(() => {
    void loadData();
    return () => abortRef.current?.abort();
  }, [loadData]);

  const authorizeGuestWork = async (assignmentId: string) => {
    if (!token) return;
    setAuthorizingId(assignmentId);
    try {
      const res = await fetch(`${API}/api/org/assignments/${assignmentId}/authorize-guest-work`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? 'Authorization failed');
      }
      await loadData();
    } catch (err) {
      window.alert(err instanceof Error ? err.message : 'Authorization failed');
    } finally {
      setAuthorizingId(null);
    }
  };

  const handleCreateRequestFromReview = (review: ReviewItem) => {
    sessionStorage.setItem(
      'hasi:review-request-draft',
      JSON.stringify({
        reviewId: review.id,
        propertyId: review.propertyId,
        propertyName: review.propertyName,
        suggestedCategoryId: review.suggestedCategoryId,
      }),
    );
    setLocation('/org/requests/new');
  };

  // Counts & Triage metrics
  const openCount = summary?.counts?.open ?? 0;
  const waitingCount = summary?.counts?.waiting ?? 0;
  const scheduledCount = summary?.counts?.scheduled ?? 0;
  const inProgressCount = summary?.counts?.inProgress ?? 0;
  const completedCount = summary?.counts?.completed ?? 0;
  const totalActiveJobs = openCount + waitingCount + scheduledCount + inProgressCount;

  // Urgent assignments (urgent or high priority, not completed)
  const urgentAssignments = allAssignments.filter(
    (a) =>
      (a.priority === 'urgent' || a.priority === 'high') &&
      !['admin_approved', 'ready_for_invoice', 'invoiced', 'completed', 'cancelled'].includes(a.status),
  );

  // Attention: guest present authorizations required
  const guestAuthNeededAssignments = allAssignments.filter(
    (a) =>
      a.status === 'accepted' &&
      a.operations?.occupancy === 'occupied' &&
      !a.guestInHouseAuthorized,
  );

  // Properties requiring attention today (turnover, check-in, check-out, urgent tickets)
  const todayOperationsProperties = properties.filter((p) => {
    const status = p.operations?.status ?? '';
    return (
      ['turnover_today', 'check_in_today', 'check_out_today', 'guest_in_house'].includes(status) ||
      (p.urgentMaintenanceCount ?? 0) > 0 ||
      (p.openMaintenanceCount ?? 0) > 0
    );
  });

  // Attention metric summary
  const totalAttentionItems =
    urgentAssignments.length +
    guestAuthNeededAssignments.length +
    urgentReviews.length;

  const firstName = me?.name?.split(' ')[0] ?? 'there';

  // Filter active assignments for the board
  const activeAssignmentsList = allAssignments.filter((a) => {
    const isCompletedOrCancelled = [
      'admin_approved',
      'ready_for_invoice',
      'invoiced',
      'completed',
      'cancelled',
    ].includes(a.status);
    if (isCompletedOrCancelled) return false;

    if (activeRequestTab === 'in_progress') {
      return a.status === 'in_progress' || a.status === 'provider_marked_complete';
    }
    if (activeRequestTab === 'scheduled') {
      return ['accepted', 'inspection_scheduled', 'inspection_done', 'quote_accepted'].includes(a.status);
    }
    if (activeRequestTab === 'waiting') {
      return a.status === 'invited' || a.status === 'draft';
    }
    return true;
  });

  const recentlyCompleted = Array.isArray(summary?.recentlyCompleted)
    ? summary.recentlyCompleted
    : [];

  return (
    <OrgLayout title="Control Center" orgName={me?.orgName ?? undefined}>
      {loading ? (
        <div className="flex flex-col items-center justify-center py-32">
          <Loader2 className="h-8 w-8 animate-spin" style={{ color: '#10A6A6' }} />
          <p className="text-xs font-semibold text-muted-foreground mt-3 tracking-wide uppercase">
            Loading Operations Control Center…
          </p>
        </div>
      ) : error ? (
        <div className="flex flex-col items-center justify-center py-24 text-center max-w-md mx-auto">
          <AlertCircle className="h-10 w-10 text-muted-foreground/40 mb-4" />
          <h2 className="font-bold text-lg text-foreground">Failed to load operations data</h2>
          <p className="text-sm text-muted-foreground mt-1 mb-5">
            Unable to connect to the Hasi server. Please verify your connection.
          </p>
          <Button onClick={loadData} variant="outline" className="gap-2">
            <RefreshCcw className="h-4 w-4" /> Retry
          </Button>
        </div>
      ) : (
        <div className="space-y-6 sm:space-y-8">
          {/* Header Bar */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-2 border-b border-slate-200/80">
            <div>
              <div className="flex items-center gap-2">
                <span className="h-2.5 w-2.5 rounded-full bg-emerald-500 ring-4 ring-emerald-100" />
                <span className="text-xs font-bold tracking-wider uppercase text-slate-500">
                  Today
                </span>
                <span className="text-xs text-slate-400">•</span>
                <span className="text-xs text-slate-500 font-medium">
                  {format(new Date(), 'EEEE, MMMM d, yyyy')}
                </span>
              </div>
              <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-[#062B4F] mt-1">
                Good day, {firstName}.
              </h1>
              <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
                {properties.length > 0
                  ? `${properties.length} homes · ${totalActiveJobs} open request${totalActiveJobs !== 1 ? 's' : ''}`
                  : 'Here is what is happening at your homes.'}
              </p>
            </div>

            {/* Global Actions */}
            <div className="flex items-center gap-2.5 flex-wrap">
              <Link href="/org/requests/new">
                <Button
                  className="gap-2 font-bold shadow-xs transition-transform active:scale-95 text-white"
                  style={{ background: '#10A6A6' }}
                >
                  <Plus className="h-4 w-4 stroke-[2.5]" />
                  Create Request
                </Button>
              </Link>
              <Link href="/org/properties">
                <Button variant="outline" className="gap-2 font-semibold bg-white">
                  <Building2 className="h-4 w-4 text-slate-500" />
                  <span className="hidden xs:inline">Portfolio</span> Properties
                </Button>
              </Link>
            </div>
          </div>

          {/* 4 KPI Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            {/* KPI 1: Attention Items */}
            <Card
              className={`transition-all border shadow-xs ${
                totalAttentionItems > 0
                  ? 'border-amber-200 bg-amber-50/50 hover:border-amber-300'
                  : 'border-slate-200 bg-white hover:border-slate-300'
              }`}
            >
              <CardContent className="p-4 sm:p-5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Attention Required
                  </span>
                  <div
                    className={`h-8 w-8 rounded-lg flex items-center justify-center ${
                      totalAttentionItems > 0
                        ? 'bg-amber-100 text-amber-700'
                        : 'bg-emerald-100 text-emerald-700'
                    }`}
                  >
                    {totalAttentionItems > 0 ? (
                      <AlertTriangle className="h-4 w-4" />
                    ) : (
                      <CheckCircle2 className="h-4 w-4" />
                    )}
                  </div>
                </div>
                <div className="mt-2 flex items-baseline gap-2">
                  <span
                    className={`text-2xl sm:text-3xl font-extrabold ${
                      totalAttentionItems > 0 ? 'text-amber-700' : 'text-slate-800'
                    }`}
                  >
                    {totalAttentionItems}
                  </span>
                  <span className="text-xs text-slate-500">
                    {totalAttentionItems > 0 ? 'items need action' : 'all clear'}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 mt-2 truncate">
                  {urgentAssignments.length > 0
                    ? `${urgentAssignments.length} urgent maintenance`
                    : 'Nothing urgent'}
                </p>
              </CardContent>
            </Card>

            {/* KPI 2: Today's Operations */}
            <Card className="border border-slate-200 bg-white shadow-xs hover:border-slate-300 transition-all">
              <CardContent className="p-4 sm:p-5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Homes with something today
                  </span>
                  <div className="h-8 w-8 rounded-lg bg-blue-50 text-blue-700 flex items-center justify-center">
                    <Calendar className="h-4 w-4" />
                  </div>
                </div>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="text-2xl sm:text-3xl font-extrabold text-[#062B4F]">
                    {todayOperationsProperties.length}
                  </span>
                  <span className="text-xs text-slate-500">active properties</span>
                </div>
                <p className="text-[11px] text-slate-500 mt-2 truncate">
                  {scheduledCount > 0
                    ? `${scheduledCount} job${scheduledCount !== 1 ? 's' : ''} scheduled`
                    : 'Turnover & guest schedule active'}
                </p>
              </CardContent>
            </Card>

            {/* KPI 3: Active In Field */}
            <Card className="border border-slate-200 bg-white shadow-xs hover:border-slate-300 transition-all">
              <CardContent className="p-4 sm:p-5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Work underway
                  </span>
                  <div
                    className="h-8 w-8 rounded-lg flex items-center justify-center text-white"
                    style={{ background: '#10A6A6' }}
                  >
                    <Wrench className="h-4 w-4" />
                  </div>
                </div>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="text-2xl sm:text-3xl font-extrabold text-[#10A6A6]">
                    {inProgressCount + scheduledCount}
                  </span>
                  <span className="text-xs text-slate-500">
                    of {totalActiveJobs} active
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 mt-2 truncate">
                  {inProgressCount} in progress · {waitingCount} awaiting provider
                </p>
              </CardContent>
            </Card>

            {/* KPI 4: Invoices & Completed */}
            <Card className="border border-slate-200 bg-white shadow-xs hover:border-slate-300 transition-all">
              <CardContent className="p-4 sm:p-5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Done & invoices
                  </span>
                  <div className="h-8 w-8 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center">
                    <Receipt className="h-4 w-4" />
                  </div>
                </div>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className="text-2xl sm:text-3xl font-extrabold text-slate-800">
                    {completedCount}
                  </span>
                  <span className="text-xs text-slate-500">jobs finalized</span>
                </div>
                <Link
                  href="/org/invoices"
                  className="text-[11px] font-semibold text-primary hover:underline mt-2 inline-flex items-center gap-1"
                >
                  View Monthly Invoices <ChevronRight className="h-3 w-3" />
                </Link>
              </CardContent>
            </Card>
          </div>

          {/* "Needs Your Attention" Section */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 text-[#062B4F]" />
                <h2 className="font-display font-bold text-base sm:text-lg text-[#062B4F]">
                  Needs Your Attention
                </h2>
              </div>
              {totalAttentionItems > 0 && (
                <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                  {totalAttentionItems} action item{totalAttentionItems !== 1 ? 's' : ''}
                </span>
              )}
            </div>

            {totalAttentionItems === 0 ? (
              <Card className="border-emerald-200/80 bg-emerald-50/40 shadow-2xs">
                <CardContent className="p-4 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="h-8 w-8 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                      <CheckCircle2 className="h-4.5 w-4.5" />
                    </div>
                    <div>
                      <p className="text-sm font-bold text-emerald-950">
                        All operations are running smoothly
                      </p>
                      <p className="text-xs text-emerald-800/80">
                        No urgent alerts, pending guest approvals, or unhandled reviews across your properties.
                      </p>
                    </div>
                  </div>
                  <Link href="/org/requests/new">
                    <Button
                      size="sm"
                      variant="outline"
                      className="hidden sm:inline-flex bg-white text-emerald-800 border-emerald-200 hover:bg-emerald-50 text-xs font-semibold"
                    >
                      + Create New Request
                    </Button>
                  </Link>
                </CardContent>
              </Card>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {/* Guest Authorizations Required */}
                {guestAuthNeededAssignments.map((a) => (
                  <Card key={a.id} className="border-purple-200 bg-purple-50/60 shadow-2xs">
                    <CardContent className="p-4 flex flex-col justify-between h-full gap-3">
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-purple-200 text-purple-900">
                            Guest Entry Authorization Needed
                          </span>
                          <span className="font-mono text-xs text-slate-500 font-semibold">
                            {a.assignmentNumber}
                          </span>
                        </div>
                        <h3 className="font-bold text-sm text-slate-900 line-clamp-1">{a.title}</h3>
                        <p className="text-xs text-slate-600 mt-0.5">
                          Property: <span className="font-semibold text-slate-900">{a.propertyName}</span> · Guest is currently in-house.
                        </p>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-purple-200/70">
                        <Link
                          href={`/org/requests/${a.id}`}
                          className="text-xs font-semibold text-purple-900 hover:underline"
                        >
                          View details
                        </Link>
                        <Button
                          size="sm"
                          className="h-8 text-xs font-bold bg-purple-700 hover:bg-purple-800 text-white"
                          disabled={authorizingId === a.id}
                          onClick={() => void authorizeGuestWork(a.id)}
                        >
                          {authorizingId === a.id ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <UserCheck className="h-3.5 w-3.5 mr-1" />
                          )}
                          Authorize Guest-Present Entry
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                ))}

                {/* Urgent Maintenance Issues */}
                {urgentAssignments.map((a) => (
                  <Card key={a.id} className="border-red-200 bg-red-50/50 shadow-2xs">
                    <CardContent className="p-4 flex flex-col justify-between h-full gap-3">
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-red-100 text-red-800 flex items-center gap-1">
                            <AlertTriangle className="h-3 w-3" /> Urgent Maintenance
                          </span>
                          <span className="font-mono text-xs text-slate-500 font-semibold">
                            {a.assignmentNumber}
                          </span>
                        </div>
                        <h3 className="font-bold text-sm text-slate-900 line-clamp-1">{a.title}</h3>
                        <p className="text-xs text-slate-600 mt-0.5">
                          Property: <span className="font-semibold text-slate-900">{a.propertyName}</span>
                        </p>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-red-200/70">
                        <span className="text-[11px] text-red-700 font-medium">
                          Status: {statusLabel(a.status)}
                        </span>
                        <Link href={`/org/requests/${a.id}`}>
                          <Button size="sm" variant="outline" className="h-8 text-xs font-bold bg-white text-red-700 border-red-200 hover:bg-red-50">
                            Open request <ArrowUpRight className="h-3.5 w-3.5 ml-1" />
                          </Button>
                        </Link>
                      </div>
                    </CardContent>
                  </Card>
                ))}

                {/* Guest Reviews Maintenance Flags */}
                {urgentReviews.map((r) => (
                  <Card key={r.id} className="border-amber-200 bg-amber-50/60 shadow-2xs">
                    <CardContent className="p-4 flex flex-col justify-between h-full gap-3">
                      <div>
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-amber-200 text-amber-900 flex items-center gap-1">
                            <Star className="h-3 w-3 fill-amber-600 text-amber-600" /> Guest Review Alert ({r.overallRating}★)
                          </span>
                          <span className="text-xs text-slate-500">{r.guestName}</span>
                        </div>
                        <h3 className="font-bold text-sm text-slate-900">{r.propertyName}</h3>
                        <p className="text-xs text-slate-700 mt-1 line-clamp-2 italic">
                          "{r.reviewText}"
                        </p>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-2 border-t border-amber-200/70">
                        <Link href="/org/reviews" className="text-xs font-semibold text-amber-900 hover:underline">
                          View all reviews
                        </Link>
                        <Button
                          size="sm"
                          className="h-8 text-xs font-bold text-white"
                          style={{ background: '#10A6A6' }}
                          onClick={() => handleCreateRequestFromReview(r)}
                        >
                          <Plus className="h-3.5 w-3.5 mr-1" />
                          Dispatch Repair
                        </Button>
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </section>

          {/* 2-Column Operational Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8">
            {/* Left Column (8 / 12) */}
            <div className="lg:col-span-7 xl:col-span-8 space-y-6">
              {/* Today's Operations / Turnover Timeline */}
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Calendar className="h-4 w-4 text-[#062B4F]" />
                    <h2 className="font-display font-bold text-base sm:text-lg text-[#062B4F]">
                      Today's check-ins, check-outs and cleanings
                    </h2>
                  </div>
                  <Link
                    href="/org/properties"
                    className="text-xs font-bold text-primary hover:underline flex items-center gap-0.5"
                  >
                    All Properties ({properties.length}) <ChevronRight className="h-3 w-3" />
                  </Link>
                </div>

                {todayOperationsProperties.length === 0 ? (
                  <Card className="border-dashed bg-white">
                    <CardContent className="py-8 text-center">
                      <Building2 className="h-7 w-7 text-muted-foreground/50 mx-auto mb-2" />
                      <p className="text-sm font-semibold text-slate-700">
                        No guest turnovers or checkouts today
                      </p>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        All property schedules are calm.
                      </p>
                    </CardContent>
                  </Card>
                ) : (
                  <div className="space-y-2.5">
                    {todayOperationsProperties.slice(0, 5).map((property) => {
                      const pmsStatus = property.operations?.status ?? 'unknown';
                      const badgeInfo = PMS_STATUS_BADGES[pmsStatus] ?? PMS_STATUS_BADGES.unknown;

                      return (
                        <Card
                          key={property.id}
                          className="border border-slate-200/90 bg-white hover:shadow-xs transition-all"
                        >
                          <CardContent className="p-4">
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2 flex-wrap mb-1">
                                  <Link
                                    href={`/org/properties/${property.id}`}
                                    className="font-bold text-sm text-[#062B4F] hover:text-primary transition-colors truncate"
                                  >
                                    {property.name}
                                  </Link>
                                  <span
                                    className={`text-[10px] px-2 py-0.5 rounded-full border ${badgeInfo.style}`}
                                  >
                                    {property.operations?.statusLabel ?? badgeInfo.label}
                                  </span>
                                </div>

                                {property.address && (
                                  <p className="text-xs text-slate-500 flex items-center gap-1 truncate">
                                    <MapPin className="h-3 w-3 shrink-0 text-slate-400" />
                                    {property.address}
                                  </p>
                                )}

                                {property.operations?.serviceWindow && (
                                  <div className="mt-1.5 flex items-center gap-1.5 text-xs text-slate-700 bg-slate-50 px-2 py-1 rounded-md border border-slate-200/60 w-fit">
                                    <Clock className="h-3 w-3 text-slate-500" />
                                    <span>{property.operations.serviceWindow}</span>
                                  </div>
                                )}
                              </div>

                              <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                                {(property.urgentMaintenanceCount ?? 0) > 0 && (
                                  <span className="text-[11px] font-bold px-2 py-1 rounded bg-red-100 text-red-800 flex items-center gap-1">
                                    <AlertTriangle className="h-3 w-3" /> {property.urgentMaintenanceCount} urgent
                                  </span>
                                )}
                                <Link href={`/org/properties/${property.id}`}>
                                  <Button
                                    variant="ghost"
                                    size="sm"
                                    className="h-8 text-xs font-semibold text-slate-700 hover:text-primary hover:bg-primary/5"
                                  >
                                    Passport <ChevronRight className="h-3.5 w-3.5 ml-0.5" />
                                  </Button>
                                </Link>
                              </div>
                            </div>
                          </CardContent>
                        </Card>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Active Requests Tracker */}
              <section className="space-y-3 pt-2">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ClipboardList className="h-4 w-4 text-[#062B4F]" />
                    <h2 className="font-display font-bold text-base sm:text-lg text-[#062B4F]">
                      Active Service Requests
                    </h2>
                  </div>

                  {/* Filter Tabs */}
                  <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg text-xs font-semibold overflow-x-auto">
                    <button
                      onClick={() => setActiveRequestTab('all')}
                      className={`px-2.5 py-1 rounded-md transition-all ${
                        activeRequestTab === 'all'
                          ? 'bg-white text-[#062B4F] shadow-2xs font-bold'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      All ({totalActiveJobs})
                    </button>
                    <button
                      onClick={() => setActiveRequestTab('in_progress')}
                      className={`px-2.5 py-1 rounded-md transition-all ${
                        activeRequestTab === 'in_progress'
                          ? 'bg-white text-primary shadow-2xs font-bold'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      In Progress ({inProgressCount})
                    </button>
                    <button
                      onClick={() => setActiveRequestTab('scheduled')}
                      className={`px-2.5 py-1 rounded-md transition-all ${
                        activeRequestTab === 'scheduled'
                          ? 'bg-white text-[#062B4F] shadow-2xs font-bold'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Scheduled ({scheduledCount})
                    </button>
                    <button
                      onClick={() => setActiveRequestTab('waiting')}
                      className={`px-2.5 py-1 rounded-md transition-all ${
                        activeRequestTab === 'waiting'
                          ? 'bg-white text-[#062B4F] shadow-2xs font-bold'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Waiting ({waitingCount})
                    </button>
                  </div>
                </div>

                {activeAssignmentsList.length === 0 ? (
                  <Card className="border-dashed bg-white">
                    <CardContent className="py-10 text-center">
                      <ClipboardList className="h-8 w-8 text-muted-foreground/40 mx-auto mb-2" />
                      <p className="text-sm font-semibold text-slate-700">
                        No active requests in this view
                      </p>
                      <p className="text-xs text-muted-foreground mt-0.5 mb-4">
                        Report a problem and Hasi sends a checked provider.
                      </p>
                      <Link href="/org/requests/new">
                        <Button
                          size="sm"
                          className="font-bold text-white"
                          style={{ background: '#10A6A6' }}
                        >
                          <Plus className="h-4 w-4 mr-1" /> New Service Request
                        </Button>
                      </Link>
                    </CardContent>
                  </Card>
                ) : (
                  <div className="space-y-2.5">
                    {activeAssignmentsList.slice(0, 6).map((a) => (
                      <Link key={a.id} href={`/org/requests/${a.id}`}>
                        <Card className="border border-slate-200 hover:border-primary/40 hover:shadow-xs transition-all cursor-pointer bg-white">
                          <CardContent className="p-4">
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2 flex-wrap mb-1.5">
                                  {a.assignmentNumber && (
                                    <span className="font-mono text-[11px] font-bold text-slate-700 bg-slate-100 px-2 py-0.5 rounded">
                                      {a.assignmentNumber}
                                    </span>
                                  )}
                                  {a.propertyName && (
                                    <span className="text-xs font-semibold text-slate-700 truncate">
                                      {a.propertyName}
                                    </span>
                                  )}
                                  {a.categoryName && (
                                    <span className="text-[10px] font-medium text-slate-500 bg-slate-50 px-1.5 py-0.5 rounded border">
                                      {a.categoryName}
                                    </span>
                                  )}
                                  {a.priority && a.priority !== 'normal' && (
                                    <span
                                      className={`text-[10px] font-bold px-2 py-0.5 rounded uppercase tracking-wider ${
                                        a.priority === 'urgent'
                                          ? 'bg-red-100 text-red-800'
                                          : 'bg-orange-100 text-orange-800'
                                      }`}
                                    >
                                      {a.priority}
                                    </span>
                                  )}
                                </div>

                                <h3 className="text-sm font-bold text-slate-900 truncate leading-snug">
                                  {a.title}
                                </h3>

                                <div className="flex items-center gap-3 text-[11px] text-slate-500 mt-2 flex-wrap">
                                  {a.appointmentDatetime ? (
                                    <span className="flex items-center gap-1 font-medium text-slate-700">
                                      <Calendar className="h-3 w-3 text-primary" />
                                      {format(new Date(a.appointmentDatetime), 'MMM d, h:mm a')}
                                    </span>
                                  ) : (
                                    <span className="flex items-center gap-1">
                                      <Clock className="h-3 w-3" />
                                      Submitted {format(new Date(a.createdAt), 'MMM d')}
                                    </span>
                                  )}

                                  {a.requestedCompletionDate && (
                                    <span>
                                      Due: {format(calendarDate(a.requestedCompletionDate), 'MMM d')}
                                    </span>
                                  )}
                                </div>
                              </div>

                              <div className="flex flex-col items-end justify-between self-stretch gap-2 shrink-0">
                                <span
                                  className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider border whitespace-nowrap ${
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

                    <div className="pt-1 text-center">
                      <Link href="/org/requests">
                        <Button variant="ghost" size="sm" className="text-xs font-bold text-primary gap-1">
                          View all {totalActiveJobs} active requests <ChevronRight className="h-3.5 w-3.5" />
                        </Button>
                      </Link>
                    </div>
                  </div>
                )}
              </section>
            </div>

            {/* Right Column (4 / 12) */}
            <div className="lg:col-span-5 xl:col-span-4 space-y-6">
              {/* Recently Completed & Verified Work */}
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600" />
                    <h2 className="font-display font-bold text-base text-[#062B4F]">
                      Recently Completed Work
                    </h2>
                  </div>
                </div>

                {recentlyCompleted.length === 0 ? (
                  <Card className="border-dashed bg-white">
                    <CardContent className="py-8 text-center">
                      <CheckCircle2 className="h-7 w-7 text-muted-foreground/40 mx-auto mb-2" />
                      <p className="text-xs font-semibold text-slate-700">No completed jobs yet</p>
                      <p className="text-[11px] text-muted-foreground mt-0.5">
                        Completed work and verified before/after proof will appear here.
                      </p>
                    </CardContent>
                  </Card>
                ) : (
                  <div className="space-y-2.5">
                    {recentlyCompleted.slice(0, 4).map((a) => (
                      <Link key={a.id} href={`/org/requests/${a.id}`}>
                        <Card className="border border-slate-200 hover:border-slate-300 hover:shadow-xs transition-all cursor-pointer bg-white">
                          <CardContent className="p-3.5">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5 mb-1">
                                  {a.assignmentNumber && (
                                    <span className="font-mono text-[10px] font-bold text-slate-600 bg-slate-100 px-1.5 py-0.2 rounded">
                                      {a.assignmentNumber}
                                    </span>
                                  )}
                                  {a.propertyName && (
                                    <span className="text-[11px] font-semibold text-slate-700 truncate">
                                      {a.propertyName}
                                    </span>
                                  )}
                                </div>
                                <h4 className="text-xs font-bold text-slate-900 truncate">
                                  {a.title}
                                </h4>
                                {a.completionDescription && (
                                  <p className="text-[11px] text-slate-600 mt-1 line-clamp-1 italic">
                                    "{a.completionDescription}"
                                  </p>
                                )}
                              </div>
                              <span className="shrink-0 text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                                Verified ✓
                              </span>
                            </div>
                          </CardContent>
                        </Card>
                      </Link>
                    ))}
                  </div>
                )}
              </section>

              {/* Guest Reviews & Quality Pulse */}
              {reviewSummary && reviewSummary.total > 0 && (
                <section className="space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Star className="h-4 w-4 text-amber-500 fill-amber-500" />
                      <h2 className="font-display font-bold text-base text-[#062B4F]">
                        Guest Quality Pulse
                      </h2>
                    </div>
                    <Link
                      href="/org/reviews"
                      className="text-xs font-bold text-primary hover:underline"
                    >
                      View ({reviewSummary.total})
                    </Link>
                  </div>

                  <Card className="border border-slate-200 bg-white shadow-2xs">
                    <CardContent className="p-4">
                      <div className="flex items-center justify-between">
                        <div>
                          <div className="flex items-baseline gap-1.5">
                            <span className="text-2xl font-extrabold text-slate-900">
                              {reviewSummary.averageRating?.toFixed(1) ?? '—'}
                            </span>
                            <span className="text-xs text-slate-500 font-medium">/ 5.0 rating</span>
                          </div>
                          <p className="text-xs text-slate-500 mt-0.5">
                            Across {reviewSummary.total} Hostfully guest reviews
                          </p>
                        </div>
                        {reviewSummary.needsAttention > 0 ? (
                          <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-amber-100 text-amber-800">
                            {reviewSummary.needsAttention} flagged
                          </span>
                        ) : (
                          <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800">
                            100% healthy
                          </span>
                        )}
                      </div>
                    </CardContent>
                  </Card>
                </section>
              )}

              {/* Quick Property Directory */}
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Building2 className="h-4 w-4 text-[#062B4F]" />
                    <h2 className="font-display font-bold text-base text-[#062B4F]">
                      Portfolio Directory
                    </h2>
                  </div>
                  <Link
                    href="/org/properties"
                    className="text-xs font-bold text-primary hover:underline"
                  >
                    Manage
                  </Link>
                </div>

                <div className="space-y-2">
                  {properties.slice(0, 4).map((p) => (
                    <Link key={p.id} href={`/org/properties/${p.id}`}>
                      <Card className="border border-slate-200/80 hover:border-slate-300 hover:shadow-2xs transition-all cursor-pointer bg-white">
                        <CardContent className="p-3 flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-slate-900 truncate">{p.name}</p>
                            <p className="text-[11px] text-slate-500 truncate">
                              {p.operations?.statusLabel ?? 'Operational'}
                            </p>
                          </div>
                          <ChevronRight className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                        </CardContent>
                      </Card>
                    </Link>
                  ))}
                </div>
              </section>
            </div>
          </div>
        </div>
      )}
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



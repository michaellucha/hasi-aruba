/**
 * /org — Property Operations dashboard home.
 *
 * API shapes (actual):
 *   GET /api/org/assignments   → OrgAssignment[]  (flat array, page/limit)
 *   GET /api/org/conversations → OrgConversation[] (flat array)
 */
import { useState, useEffect } from 'react';
import { Link } from 'wouter';
import { OrgLayout } from '@/components/org/org-layout';
import { useOrgAuth } from '@/contexts/org-auth-context';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import {
  Loader2, ClipboardList, MessageSquare, Plus, CheckCircle2,
  Clock, Zap, AlertCircle, Building2, Receipt,
} from 'lucide-react';
import { format } from 'date-fns';

const API = import.meta.env.BASE_URL.replace(/\/$/, '');

interface OrgMe {
  id: string;
  name: string;
  email: string;
  orgRole: string;
  orgName: string | null;
}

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

/** Shape returned by GET /api/org/conversations */
interface OrgConversation {
  id: string;
  unreadCount: number;
}

interface InvoiceSummary {
  month: number;
  year: number;
  billingPeriod: string;
  amountToBePaid: number;
  paidThisMonth: number;
  activeInvoicesCount: number;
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

const ACTIVE_STATUSES = new Set([
  'invited', 'accepted', 'inspection_scheduled', 'inspection_done',
  'quoted', 'quote_accepted', 'in_progress', 'provider_marked_complete',
  'changes_requested', 'admin_approved', 'ready_for_invoice', 'invoiced',
]);
const PENDING_STATUSES = new Set(['quoted', 'quote_declined', 'changes_requested']);
const IN_PROGRESS_STATUSES = new Set(['accepted', 'inspection_scheduled', 'inspection_done', 'quote_accepted', 'in_progress']);

export default function OrgHomePage() {
  const { token } = useOrgAuth();
  const [me, setMe] = useState<OrgMe | null>(null);
  const [assignments, setAssignments] = useState<OrgAssignment[]>([]);
  const [unreadMessages, setUnreadMessages] = useState(0);
  const [invoiceSummary, setInvoiceSummary] = useState<InvoiceSummary | null>(null);
  const [loading, setLoading] = useState(true);

  const authHeaders = { Authorization: `Bearer ${token}` };

  useEffect(() => {
    if (!token) return;
    const now = new Date();
    const month = now.getMonth() + 1;
    const year = now.getFullYear();
    Promise.all([
      fetch(`${API}/api/org/me`, { headers: authHeaders }).then(r => r.ok ? r.json() : null),
      // Fetch a generous page so we can compute counts client-side
      fetch(`${API}/api/org/assignments?limit=100`, { headers: authHeaders }).then(r => r.ok ? r.json() : []),
      fetch(`${API}/api/org/conversations`, { headers: authHeaders }).then(r => r.ok ? r.json() : []),
      fetch(`${API}/api/org/invoices/summary?month=${month}&year=${year}`, { headers: authHeaders }).then(r => r.ok ? r.json() : null),
    ]).then(([meData, asgData, convData, summaryData]) => {
      if (meData) setMe(meData as OrgMe);
      const asgList = Array.isArray(asgData) ? asgData as OrgAssignment[] : [];
      setAssignments(asgList);
      const convList = Array.isArray(convData) ? convData as OrgConversation[] : [];
      setUnreadMessages(convList.reduce((sum, c) => sum + (c.unreadCount ?? 0), 0));
      if (summaryData) setInvoiceSummary(summaryData as InvoiceSummary);
    }).finally(() => setLoading(false));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const activeCount = assignments.filter(a => ACTIVE_STATUSES.has(a.status)).length;
  const pendingCount = assignments.filter(a => PENDING_STATUSES.has(a.status)).length;
  const inProgressCount = assignments.filter(a => IN_PROGRESS_STATUSES.has(a.status)).length;
  const recentAssignments = assignments.slice(0, 5);

  const firstName = me?.name?.split(' ')[0] ?? 'there';

  return (
    <OrgLayout title="Dashboard" orgName={me?.orgName ?? undefined}>
      <div className="container mx-auto px-4 sm:px-6 max-w-3xl py-6">
        {loading ? (
          <div className="flex items-center justify-center py-24">
            <Loader2 className="h-7 w-7 animate-spin" style={{ color: '#10A6A6' }} />
          </div>
        ) : (
          <div className="space-y-6">
            {/* Greeting */}
            <div className="flex items-center justify-between">
              <div>
                <h1 className="font-display text-2xl font-bold" style={{ color: '#062B4F' }}>
                  Hi, {firstName} 👋
                </h1>
                {me?.orgName && (
                  <p className="text-sm text-muted-foreground mt-0.5">{me.orgName}</p>
                )}
              </div>
              <Link href="/org/requests/new">
                <Button className="gap-1.5 shrink-0" style={{ background: '#10A6A6' }}>
                  <Plus className="h-4 w-4" />
                  <span className="hidden sm:inline">New request</span>
                </Button>
              </Link>
            </div>

            {/* Summary cards */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <Link href="/org/requests">
                <Card className="hover:shadow-sm transition-shadow cursor-pointer">
                  <CardContent className="p-4 text-center">
                    <div className="text-3xl font-bold" style={{ color: '#062B4F' }}>{activeCount}</div>
                    <div className="text-xs text-muted-foreground mt-1 flex items-center justify-center gap-1">
                      <ClipboardList className="h-3 w-3" /> Active
                    </div>
                  </CardContent>
                </Card>
              </Link>
              <Link href="/org/requests">
                <Card className="hover:shadow-sm transition-shadow cursor-pointer">
                  <CardContent className="p-4 text-center">
                    <div className="text-3xl font-bold text-orange-600">{pendingCount}</div>
                    <div className="text-xs text-muted-foreground mt-1 flex items-center justify-center gap-1">
                      <AlertCircle className="h-3 w-3" /> Needs action
                    </div>
                  </CardContent>
                </Card>
              </Link>
              <Link href="/org/requests">
                <Card className="hover:shadow-sm transition-shadow cursor-pointer">
                  <CardContent className="p-4 text-center">
                    <div className="text-3xl font-bold text-blue-600">{inProgressCount}</div>
                    <div className="text-xs text-muted-foreground mt-1 flex items-center justify-center gap-1">
                      <Zap className="h-3 w-3" /> In progress
                    </div>
                  </CardContent>
                </Card>
              </Link>
              <Link href="/org/messages">
                <Card className="hover:shadow-sm transition-shadow cursor-pointer">
                  <CardContent className="p-4 text-center">
                    <div
                      className="text-3xl font-bold"
                      style={{ color: unreadMessages > 0 ? '#10A6A6' : '#062B4F' }}
                    >
                      {unreadMessages}
                    </div>
                    <div className="text-xs text-muted-foreground mt-1 flex items-center justify-center gap-1">
                      <MessageSquare className="h-3 w-3" /> Unread msgs
                    </div>
                  </CardContent>
                </Card>
              </Link>
            </div>

            {/* Monthly invoice summary card */}
            {invoiceSummary && (
              <section>
                <div className="flex items-center justify-between mb-2">
                  <h2 className="font-semibold text-sm flex items-center gap-1.5" style={{ color: '#062B4F' }}>
                    <Receipt className="h-4 w-4" />
                    {format(new Date(), 'MMMM yyyy')} · Invoices
                  </h2>
                  <Link href="/org/invoices">
                    <Button variant="ghost" size="sm" className="text-xs h-7" style={{ color: '#10A6A6' }}>
                      View all →
                    </Button>
                  </Link>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <Link href="/org/invoices?status=unpaid">
                    <Card className="hover:shadow-sm transition-shadow cursor-pointer">
                      <CardContent className="p-3 text-center">
                        <div className="text-lg font-bold text-orange-600">
                          {invoiceSummary.amountToBePaid.toFixed(0)}
                        </div>
                        <div className="text-[10px] text-muted-foreground mt-0.5 leading-tight">
                          AWG to pay
                        </div>
                      </CardContent>
                    </Card>
                  </Link>
                  <Link href="/org/invoices?status=paid">
                    <Card className="hover:shadow-sm transition-shadow cursor-pointer">
                      <CardContent className="p-3 text-center">
                        <div className="text-lg font-bold text-green-600">
                          {invoiceSummary.paidThisMonth.toFixed(0)}
                        </div>
                        <div className="text-[10px] text-muted-foreground mt-0.5 leading-tight">
                          AWG paid
                        </div>
                      </CardContent>
                    </Card>
                  </Link>
                  <Link href="/org/invoices">
                    <Card className="hover:shadow-sm transition-shadow cursor-pointer">
                      <CardContent className="p-3 text-center">
                        <div className="text-lg font-bold" style={{ color: '#062B4F' }}>
                          {invoiceSummary.activeInvoicesCount}
                        </div>
                        <div className="text-[10px] text-muted-foreground mt-0.5 leading-tight">
                          Active invoice{invoiceSummary.activeInvoicesCount !== 1 ? 's' : ''}
                        </div>
                      </CardContent>
                    </Card>
                  </Link>
                </div>
              </section>
            )}

            {/* Recent requests */}
            <section>
              <div className="flex items-center justify-between mb-3">
                <h2 className="font-semibold text-base" style={{ color: '#062B4F' }}>
                  Recent requests
                </h2>
                <Link href="/org/requests">
                  <Button variant="ghost" size="sm" className="text-xs h-7" style={{ color: '#10A6A6' }}>
                    View all →
                  </Button>
                </Link>
              </div>

              {recentAssignments.length === 0 ? (
                <Card className="border-dashed">
                  <CardContent className="py-10 text-center">
                    <Building2 className="h-8 w-8 mx-auto text-muted-foreground mb-3" />
                    <p className="text-sm text-muted-foreground">No requests yet</p>
                    <p className="text-xs text-muted-foreground mt-1">Submit your first service request to get started</p>
                    <Link href="/org/requests/new">
                      <Button size="sm" className="mt-4" style={{ background: '#10A6A6' }}>
                        New request
                      </Button>
                    </Link>
                  </CardContent>
                </Card>
              ) : (
                <div className="space-y-2">
                  {recentAssignments.map(a => (
                    <Link key={a.id} href={`/org/requests/${a.id}`}>
                      <Card className="hover:shadow-sm transition-shadow cursor-pointer">
                        <CardContent className="p-4 flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              {a.assignmentNumber && (
                                <span className="font-mono text-xs font-semibold text-muted-foreground">
                                  {a.assignmentNumber}
                                </span>
                              )}
                              {a.propertyName && (
                                <span className="text-xs text-muted-foreground truncate">
                                  {a.propertyName}
                                </span>
                              )}
                            </div>
                            <p className="text-sm font-medium mt-0.5 truncate">{a.title}</p>
                            <div className="flex items-center gap-1 text-xs text-muted-foreground mt-1">
                              <Clock className="h-3 w-3" />
                              {format(new Date(a.createdAt), 'MMM d, yyyy')}
                            </div>
                          </div>
                          <div className="flex-shrink-0">
                            <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium border whitespace-nowrap ${STATUS_COLORS[a.status] ?? 'bg-gray-50 text-gray-600 border-gray-200'}`}>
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

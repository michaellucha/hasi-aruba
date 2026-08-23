import { useState } from 'react';
import { AdminLayout } from '@/components/admin-layout';
import { useGetAdminOverview, useGetThisWeekAppointments } from '@workspace/api-client-react';
import { Link } from 'wouter';
import { format } from 'date-fns';
import {
  FileText, FileCheck, MessageSquare, Users, Briefcase, Clock,
  AlertTriangle, MessagesSquare, DollarSign, AlertCircle,
  CheckCircle2, Star, ArrowRight, Calendar, User, Smartphone, Share, Receipt,
} from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { useInstallPrompt } from '@/hooks/use-install-prompt';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from '@/components/ui/dialog';

interface MetricCard {
  label: string;
  value: string | number;
  icon: React.ElementType;
  href?: string | null;
  variant?: 'default' | 'warning' | 'danger' | 'success' | 'muted';
}

function MetricTile({ label, value, icon: Icon, href, variant = 'default' }: MetricCard) {
  const variantStyles: Record<string, string> = {
    default: 'border-border',
    warning: 'border-amber-200 bg-amber-50/50',
    danger:  'border-red-200 bg-red-50/40',
    success: 'border-green-200 bg-green-50/40',
    muted:   'border-border bg-muted/30',
  };
  const iconStyles: Record<string, string> = {
    default: 'text-primary',
    warning: 'text-amber-600',
    danger:  'text-red-600',
    success: 'text-green-600',
    muted:   'text-muted-foreground',
  };

  const inner = (
    <div className={`rounded-xl border p-4 flex flex-col gap-3 transition-all ${variantStyles[variant]} ${href ? 'hover:shadow-md hover:border-primary/30 cursor-pointer group' : ''}`}>
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-medium text-muted-foreground leading-tight">{label}</p>
        <Icon className={`h-4 w-4 shrink-0 mt-0.5 ${iconStyles[variant]}`} />
      </div>
      <div className="flex items-end justify-between gap-2">
        <span className="text-2xl font-bold font-display leading-none">{value}</span>
        {href && (
          <ArrowRight className="h-3.5 w-3.5 text-muted-foreground group-hover:text-primary group-hover:translate-x-0.5 transition-all shrink-0" />
        )}
      </div>
    </div>
  );

  return href ? <Link href={href}>{inner}</Link> : inner;
}

function SectionHeader({ title, description }: { title: string; description?: string }) {
  return (
    <div className="mb-3">
      <h2 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">{title}</h2>
      {description && <p className="text-xs text-muted-foreground/70 mt-0.5">{description}</p>}
    </div>
  );
}

function SkeletonTile() {
  return (
    <div className="rounded-xl border border-border p-4 space-y-3 animate-pulse">
      <div className="h-3 bg-muted rounded w-2/3" />
      <div className="h-7 bg-muted rounded w-1/2" />
    </div>
  );
}

function WeeklyAgenda() {
  const { data, isLoading } = useGetThisWeekAppointments();

  if (isLoading) {
    return (
      <div className="space-y-2">
        {[1, 2, 3].map(i => (
          <div key={i} className="h-14 bg-muted rounded-xl animate-pulse" />
        ))}
      </div>
    );
  }

  const items = data?.items ?? [];

  if (!items.length) {
    return (
      <Card>
        <CardContent className="p-6 flex flex-col items-center justify-center gap-2 text-center text-muted-foreground">
          <Calendar className="h-8 w-8 opacity-30" />
          <p className="text-sm">No confirmed appointments this week</p>
        </CardContent>
      </Card>
    );
  }

  // Group by day
  const byDay = new Map<string, typeof items>();
  for (const appt of items) {
    const dayKey = format(new Date(appt.proposedAppointmentAt), 'EEEE, MMMM d');
    if (!byDay.has(dayKey)) byDay.set(dayKey, []);
    byDay.get(dayKey)!.push(appt);
  }

  return (
    <div className="space-y-4">
      {Array.from(byDay.entries()).map(([day, appts]) => (
        <div key={day}>
          <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">{day}</p>
          <div className="space-y-2">
            {appts.map(appt => {
              const d = new Date(appt.proposedAppointmentAt);
              const timeStr = format(d, 'HH:mm');
              const endStr = appt.appointmentWindowEndAt ? ` – ${format(new Date(appt.appointmentWindowEndAt), 'HH:mm')}` : '';
              return (
                <Card key={appt.id} className="border-l-4 border-l-secondary">
                  <CardContent className="p-4">
                    <div className="flex items-start justify-between gap-3 flex-wrap">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap mb-1">
                          <span className="text-sm font-semibold">{timeStr}{endStr}</span>
                          <span className="font-mono text-xs text-muted-foreground">{appt.requestNumber}</span>
                        </div>
                        {appt.title && (
                          <p className="text-sm text-muted-foreground truncate">{appt.title}</p>
                        )}
                        <div className="flex items-center gap-3 mt-1.5 flex-wrap text-xs text-muted-foreground">
                          <span className="flex items-center gap-1">
                            <User className="h-3 w-3" />
                            {appt.providerName}
                          </span>
                          {appt.customerName && (
                            <span>Customer: {appt.customerName}</span>
                          )}
                        </div>
                      </div>
                      <Link href={`/admin/jobs`}>
                        <span className="text-xs text-primary hover:underline font-medium whitespace-nowrap">{appt.jobNumber}</span>
                      </Link>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

export default function AdminDashboardPage() {
  const { data: overview, isLoading } = useGetAdminOverview();
  const [showIosSheet, setShowIosSheet] = useState(false);
  const { canShow, isIos, isStandalone, triggerInstall, dismiss } =
    useInstallPrompt('admin-install-dismissed');

  if (isLoading) {
    return (
      <AdminLayout>
        <div className="space-y-8">
          <div>
            <h1 className="font-display text-2xl font-bold">Dashboard</h1>
            <p className="text-muted-foreground text-sm mt-1">Platform overview</p>
          </div>
          {([4, 4, 4] as const).map((count, gi) => (
            <div key={gi}>
              <div className="h-3 bg-muted rounded w-24 mb-3 animate-pulse" />
              <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {Array.from({ length: count }).map((_, i) => <SkeletonTile key={i} />)}
              </div>
            </div>
          ))}
        </div>
      </AdminLayout>
    );
  }

  const o = overview;

  return (
    <AdminLayout>
      <div className="space-y-8">
        {/* Page header */}
        <div>
          <h1 className="font-display text-2xl font-bold">Dashboard</h1>
          <p className="text-muted-foreground text-sm mt-1">Platform overview</p>
        </div>

        {/* ── Requests pipeline ─────────────────────────────────── */}
        <section>
          <SectionHeader title="Requests pipeline" description="Active customer requests by stage" />
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <MetricTile
              label="New Requests"
              value={o?.newRequests ?? 0}
              icon={FileText}
              href="/admin/requests?status=received"
              variant={(o?.newRequests ?? 0) > 0 ? 'warning' : 'default'}
            />
            <MetricTile
              label="Awaiting Review"
              value={o?.requestsAwaitingReview ?? 0}
              icon={FileCheck}
              href="/admin/requests?status=under_review"
              variant={(o?.requestsAwaitingReview ?? 0) > 0 ? 'warning' : 'default'}
            />
            <MetricTile
              label="Provider Responses"
              value={o?.providerResponses ?? 0}
              icon={MessageSquare}
              href="/admin/requests?status=responses_received"
              variant={(o?.providerResponses ?? 0) > 0 ? 'warning' : 'default'}
            />
            <MetricTile
              label="Options Awaiting Client"
              value={o?.optionsAwaitingClient ?? 0}
              icon={Users}
              href="/admin/requests?status=options_available"
            />
          </div>
        </section>

        {/* ── Jobs & activity ───────────────────────────────────── */}
        <section>
          <SectionHeader title="Jobs & activity" />
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <MetricTile
              label="Active Jobs"
              value={o?.activeJobs ?? 0}
              icon={Briefcase}
              href="/admin/jobs"
              variant="default"
            />
            <MetricTile
              label="Confirmations Pending"
              value={o?.confirmationsPending ?? 0}
              icon={Clock}
              variant={(o?.confirmationsPending ?? 0) > 0 ? 'warning' : 'default'}
            />
            <MetricTile
              label="Completed Jobs"
              value={o?.completedJobs ?? 0}
              icon={CheckCircle2}
              variant="success"
            />
            <MetricTile
              label="Disputes"
              value={o?.disputes ?? 0}
              icon={AlertTriangle}
              variant={(o?.disputes ?? 0) > 0 ? 'danger' : 'muted'}
            />
          </div>
        </section>

        {/* ── This week's appointments ──────────────────────────── */}
        <section>
          <SectionHeader
            title="This week's appointments"
            description={`Confirmed visits this Mon–Sun · ${o?.appointmentsThisWeek ?? 0} total`}
          />
          <WeeklyAgenda />
        </section>

        {/* ── Financial & communication ─────────────────────────── */}
        <section>
          <SectionHeader title="Financial & communications" />
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <MetricTile
              label="Pending Provider Balance"
              value={`AWG ${(o?.pendingProviderBalanceAwg ?? 0).toFixed(0)}`}
              icon={DollarSign}
              variant={(o?.pendingProviderBalanceAwg ?? 0) > 0 ? 'warning' : 'muted'}
            />
            <MetricTile
              label="Overdue Statements"
              value={o?.overdueStatements ?? 0}
              icon={AlertCircle}
              variant={(o?.overdueStatements ?? 0) > 0 ? 'danger' : 'muted'}
            />
            <MetricTile
              label="WhatsApp Pending"
              value={o?.whatsappPending ?? 0}
              icon={MessagesSquare}
              href="/admin/whatsapp-queue"
              variant={(o?.whatsappPending ?? 0) > 0 ? 'warning' : 'muted'}
            />
            <MetricTile
              label="Direct WA Pending"
              value={o?.directWhatsappPending ?? 0}
              icon={MessagesSquare}
              href="/admin/direct-whatsapp-queue"
              variant={(o?.directWhatsappPending ?? 0) > 0 ? 'warning' : 'muted'}
            />
            <MetricTile
              label="Unpaid Direct Invoices"
              value={o?.directUnpaidInvoiceCount ?? 0}
              icon={Receipt}
              href="/admin/direct/invoices?status=unpaid"
              variant={(o?.directUnpaidInvoiceCount ?? 0) > 0 ? 'warning' : 'muted'}
            />
            <MetricTile
              label="Verified Reviews"
              value={o?.verifiedReviews ?? 0}
              icon={Star}
              href="/admin/reviews"
              variant="default"
            />
          </div>
        </section>

        {/* ── Install app ───────────────────────────────────────── */}
        {canShow && (
          <section>
            <Card className="border-primary/30 bg-primary/5">
              <CardContent className="p-4 flex items-center gap-4">
                <div className="h-10 w-10 rounded-xl bg-primary flex items-center justify-center shrink-0">
                  <Smartphone className="h-5 w-5 text-primary-foreground" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold">Install Admin App</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    Add the admin portal to your home screen for quick access
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <Button
                    size="sm"
                    onClick={() => {
                      if (canShow && !isIos) {
                        void triggerInstall();
                      } else {
                        setShowIosSheet(true);
                      }
                    }}
                  >
                    Install
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-muted-foreground"
                    onClick={() => dismiss()}
                    aria-label="Dismiss install prompt"
                  >
                    ✕
                  </Button>
                </div>
              </CardContent>
            </Card>
          </section>
        )}

        {/* iOS install instructions dialog */}
        <Dialog open={showIosSheet} onOpenChange={setShowIosSheet}>
          <DialogContent className="max-w-sm">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Smartphone className="h-5 w-5 text-primary" />
                Add to Home Screen
              </DialogTitle>
              <DialogDescription className="text-left space-y-3 pt-2">
                <p>To install the admin portal on your iPhone or iPad:</p>
                <ol className="space-y-2 text-sm">
                  <li className="flex items-start gap-2">
                    <span className="flex h-5 w-5 items-center justify-center rounded-full text-xs font-bold text-primary-foreground bg-primary shrink-0 mt-0.5">1</span>
                    <span>Tap the <Share className="inline h-4 w-4 mx-0.5 align-text-bottom" /> <strong>Share</strong> button in Safari's toolbar</span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="flex h-5 w-5 items-center justify-center rounded-full text-xs font-bold text-primary-foreground bg-primary shrink-0 mt-0.5">2</span>
                    <span>Scroll down and tap <strong>"Add to Home Screen"</strong></span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="flex h-5 w-5 items-center justify-center rounded-full text-xs font-bold text-primary-foreground bg-primary shrink-0 mt-0.5">3</span>
                    <span>Tap <strong>"Add"</strong> — the admin portal will appear on your home screen</span>
                  </li>
                </ol>
              </DialogDescription>
            </DialogHeader>
          </DialogContent>
        </Dialog>
      </div>
    </AdminLayout>
  );
}

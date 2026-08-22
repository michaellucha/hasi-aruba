import React, { useState } from 'react';
import { ProviderLayout } from '@/components/provider-layout';
import { useGetProviderEarnings } from '@workspace/api-client-react';
import type { GetProviderEarningsParams, EarningsJob } from '@workspace/api-client-react';
import { useAuth } from '@/contexts/auth-context';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/contexts/i18n-context';
import {
  DollarSign,
  Clock,
  CheckCircle2,
  TrendingUp,
  ChevronDown,
  ChevronUp,
  Briefcase,
  Calendar,
  BarChart2,
  X,
  Tag,
} from 'lucide-react';

// ─── Period config ────────────────────────────────────────────────────────────

const PERIOD_PRESETS = [
  { id: 'this_month', label: 'This Month' },
  { id: 'last_month', label: 'Last Month' },
  { id: 'last_3_months', label: 'Last 3 Months' },
  { id: 'this_year', label: 'This Year' },
  { id: 'last_year', label: 'Last Year' },
  { id: 'all_time', label: 'All Time' },
  { id: 'custom', label: 'Pick Month…' },
] as const;

type PeriodId = typeof PERIOD_PRESETS[number]['id'];

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

function buildYears() {
  const currentYear = new Date().getFullYear();
  const years: number[] = [];
  for (let y = currentYear; y >= currentYear - 5; y--) years.push(y);
  return years;
}

// ─── AWG formatting ───────────────────────────────────────────────────────────

function awg(amount: number) {
  return `AWG ${amount.toFixed(2)}`;
}

// ─── Period Selector ──────────────────────────────────────────────────────────

function PeriodSelector({
  period,
  customYear,
  customMonth,
  onChange,
}: {
  period: PeriodId;
  customYear: number;
  customMonth: number;
  onChange: (period: PeriodId, year?: number, month?: number) => void;
}) {
  const [showCustom, setShowCustom] = useState(false);
  const [pickYear, setPickYear] = useState(customYear);
  const [pickMonth, setPickMonth] = useState(customMonth);
  const years = buildYears();

  const handlePreset = (id: PeriodId) => {
    if (id === 'custom') {
      setShowCustom(true);
    } else {
      setShowCustom(false);
      onChange(id);
    }
  };

  const applyCustom = () => {
    setShowCustom(false);
    onChange('custom', pickYear, pickMonth);
  };

  const periodLabel = period === 'custom'
    ? `${MONTHS[customMonth - 1]} ${customYear}`
    : PERIOD_PRESETS.find(p => p.id === period)?.label ?? '';

  return (
    <div className="space-y-3">
      {/* Scrollable chip bar */}
      <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-none">
        {PERIOD_PRESETS.map(p => {
          const isActive = p.id === 'custom' ? period === 'custom' : period === p.id;
          return (
            <button
              key={p.id}
              onClick={() => handlePreset(p.id as PeriodId)}
              className={[
                'shrink-0 px-3 py-1.5 rounded-full text-xs font-semibold border transition-all whitespace-nowrap',
                isActive
                  ? 'bg-secondary text-secondary-foreground border-secondary shadow-sm'
                  : 'bg-background text-muted-foreground border-border hover:border-secondary/50 hover:text-foreground',
              ].join(' ')}
            >
              {p.label}
            </button>
          );
        })}
      </div>

      {/* Custom month picker */}
      {showCustom && (
        <Card className="border-secondary/30">
          <CardContent className="p-4">
            <div className="flex items-center gap-3 flex-wrap">
              <select
                value={pickMonth}
                onChange={e => setPickMonth(Number(e.target.value))}
                className="h-9 rounded-lg border border-input bg-background px-2 text-sm flex-1 min-w-[120px]"
              >
                {MONTHS.map((m, i) => (
                  <option key={m} value={i + 1}>{m}</option>
                ))}
              </select>
              <select
                value={pickYear}
                onChange={e => setPickYear(Number(e.target.value))}
                className="h-9 rounded-lg border border-input bg-background px-2 text-sm w-[90px]"
              >
                {years.map(y => <option key={y} value={y}>{y}</option>)}
              </select>
              <Button size="sm" onClick={applyCustom} className="h-9">View</Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setShowCustom(false)}
                className="h-9 text-muted-foreground"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Active period label */}
      {!showCustom && (
        <p className="text-xs text-muted-foreground">
          Showing data for: <span className="font-semibold text-foreground">{periodLabel}</span>
        </p>
      )}
    </div>
  );
}

// ─── Stat card ────────────────────────────────────────────────────────────────

function EarningsStatCard({
  label,
  value,
  sub,
  icon: Icon,
  accentClass,
  isActive,
  onClick,
}: {
  label: string;
  value: string;
  sub?: string;
  icon: React.ElementType;
  accentClass: string;
  isActive: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={[
        'w-full text-left rounded-xl border transition-all',
        isActive
          ? 'border-secondary/60 shadow-md ring-1 ring-secondary/30'
          : 'border-border hover:border-secondary/30 hover:shadow-sm',
      ].join(' ')}
    >
      <div className="p-5">
        <div className="flex items-start justify-between mb-3">
          <p className="text-xs font-medium text-muted-foreground leading-tight">{label}</p>
          <div className={`h-8 w-8 rounded-lg flex items-center justify-center shrink-0 ${accentClass}`}>
            <Icon className="h-4 w-4" />
          </div>
        </div>
        <div className="font-display text-2xl font-bold mb-0.5">{value}</div>
        {sub && <p className="text-xs text-muted-foreground">{sub}</p>}
        <p className="text-[11px] text-secondary mt-2 font-medium flex items-center gap-0.5">
          {isActive ? (
            <><ChevronUp className="h-3 w-3" />Hide jobs</>
          ) : (
            <><ChevronDown className="h-3 w-3" />View jobs</>
          )}
        </p>
      </div>
    </button>
  );
}

// ─── Job row ──────────────────────────────────────────────────────────────────

function JobRow({ job }: { job: EarningsJob }) {
  const isPaid = job.paymentStatus === 'paid';
  return (
    <div className="flex items-start gap-3 py-3 border-b last:border-0">
      <div className={[
        'h-8 w-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5',
        isPaid ? 'bg-green-50 text-green-700' : 'bg-amber-50 text-amber-700',
      ].join(' ')}>
        {isPaid ? <CheckCircle2 className="h-4 w-4" /> : <Clock className="h-4 w-4" />}
      </div>
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap mb-0.5">
          <span className="font-mono text-xs font-semibold">{job.jobNumber}</span>
          <span className={[
            'text-[10px] px-1.5 py-0.5 rounded-full border font-semibold',
            isPaid
              ? 'bg-green-50 text-green-700 border-green-200'
              : 'bg-amber-50 text-amber-700 border-amber-200',
          ].join(' ')}>
            {isPaid ? 'Paid' : 'Unpaid'}
          </span>
          <span className={[
            'text-[10px] px-1.5 py-0.5 rounded-full border font-medium',
            job.source === 'direct'
              ? 'bg-purple-50 text-purple-700 border-purple-200'
              : 'bg-blue-50 text-blue-700 border-blue-200',
          ].join(' ')}>
            {job.source === 'direct' ? 'Direct' : 'Marketplace'}
          </span>
        </div>
        {job.service && (
          <p className="text-xs text-muted-foreground truncate mb-0.5">{job.service}</p>
        )}
        <div className="flex items-center gap-3 text-xs text-muted-foreground flex-wrap">
          {job.completionDate && (
            <span className="flex items-center gap-0.5">
              <Calendar className="h-3 w-3 shrink-0" />
              {new Date(job.completionDate).toLocaleDateString()}
            </span>
          )}
          {isPaid && job.paidDate && (
            <span className="text-green-600">
              Paid {new Date(job.paidDate).toLocaleDateString()}
            </span>
          )}
        </div>
      </div>
      <div className="text-right shrink-0">
        <p className="text-sm font-semibold">{awg(job.providerAmountAwg)}</p>
        {job.hasiFeeAwg > 0 && (
          <p className="text-xs text-muted-foreground">
            Fee: {awg(job.hasiFeeAwg)}
          </p>
        )}
      </div>
    </div>
  );
}

// ─── Job panel ────────────────────────────────────────────────────────────────

function JobPanel({ jobs, title, emptyText }: { jobs: EarningsJob[]; title: string; emptyText: string }) {
  return (
    <Card className="border-secondary/20 bg-secondary/5">
      <CardHeader className="pb-2 pt-4 px-4">
        <CardTitle className="text-sm font-semibold flex items-center gap-2">
          <Briefcase className="h-4 w-4 text-secondary" />
          {title}
          <span className="text-muted-foreground font-normal">· {jobs.length}</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="pt-0 px-4 pb-3">
        {jobs.length === 0 ? (
          <p className="text-xs text-muted-foreground py-3">{emptyText}</p>
        ) : (
          jobs.map(j => <JobRow key={`${j.source}-${j.id}`} job={j} />)
        )}
      </CardContent>
    </Card>
  );
}

// ─── Skeleton ─────────────────────────────────────────────────────────────────

function SkeletonCard() {
  return (
    <div className="rounded-xl border border-border animate-pulse p-5">
      <div className="flex items-start justify-between mb-3">
        <div className="h-3 bg-muted rounded w-24" />
        <div className="h-8 w-8 bg-muted rounded-lg" />
      </div>
      <div className="h-7 bg-muted rounded w-32 mb-1" />
      <div className="h-3 bg-muted rounded w-16 mt-2" />
    </div>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────

type DrilldownFilter = 'unpaid' | 'paid' | 'all' | null;

export default function ProviderEarningsPage() {
  const { token } = useAuth();
  const now = new Date();
  const [period, setPeriod] = useState<PeriodId>('this_month');
  const [customYear, setCustomYear] = useState(now.getFullYear());
  const [customMonth, setCustomMonth] = useState(now.getMonth() + 1);
  const [drilldown, setDrilldown] = useState<DrilldownFilter>(null);

  const params: GetProviderEarningsParams = { period };
  if (period === 'custom') {
    params.year = customYear;
    params.month = customMonth;
  }

  const { data, isLoading, isError } = useGetProviderEarnings(params, {
    request: token ? { headers: { Authorization: `Bearer ${token}` } } : undefined,
  });

  const periodStats = data?.periodStats;
  const lifetimeStats = data?.lifetimeStats;
  const allJobs: EarningsJob[] = data?.jobs ?? [];

  const unpaidJobs = allJobs.filter(j => j.paymentStatus === 'unpaid');
  const paidJobs = allJobs.filter(j => j.paymentStatus === 'paid');

  const handlePeriodChange = (newPeriod: PeriodId, year?: number, month?: number) => {
    setPeriod(newPeriod);
    if (year !== undefined) setCustomYear(year);
    if (month !== undefined) setCustomMonth(month);
    setDrilldown(null);
  };

  const toggleDrilldown = (filter: DrilldownFilter) => {
    setDrilldown(prev => prev === filter ? null : filter);
  };

  const drilldownJobs =
    drilldown === 'unpaid' ? unpaidJobs :
    drilldown === 'paid' ? paidJobs :
    drilldown === 'all' ? allJobs : [];

  const drilldownTitle =
    drilldown === 'unpaid' ? 'Jobs to Be Paid' :
    drilldown === 'paid' ? 'Paid Jobs' :
    drilldown === 'all' ? 'All Completed Jobs' : '';

  return (
    <ProviderLayout>
      <div className="space-y-6 max-w-2xl">
        {/* Header */}
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold">Earnings</h1>
          <p className="text-sm text-muted-foreground mt-1">Your earnings and payment history</p>
        </div>

        {isError && (
          <Card className="border-destructive/40 bg-destructive/5">
            <CardContent className="p-4 text-sm text-destructive">
              Your earnings data could not be loaded. Please refresh the page or sign in again.
            </CardContent>
          </Card>
        )}

        {/* Period selector */}
        <PeriodSelector
          period={period}
          customYear={customYear}
          customMonth={customMonth}
          onChange={handlePeriodChange}
        />

        {/* Period stat cards */}
        <div>
          <h2 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-3">Period Stats</h2>
          {isLoading ? (
            <div className="grid sm:grid-cols-3 gap-3">
              <SkeletonCard /><SkeletonCard /><SkeletonCard />
            </div>
          ) : (
            <div className="grid sm:grid-cols-3 gap-3">
              <EarningsStatCard
                label="Total to Be Paid"
                value={awg(periodStats?.totalToBePaidAwg ?? 0)}
                sub={`${unpaidJobs.length} job${unpaidJobs.length !== 1 ? 's' : ''}`}
                icon={Clock}
                accentClass="bg-amber-100 text-amber-700"
                isActive={drilldown === 'unpaid'}
                onClick={() => toggleDrilldown('unpaid')}
              />
              <EarningsStatCard
                label="Paid"
                value={awg(periodStats?.paidAwg ?? 0)}
                sub={`${paidJobs.length} job${paidJobs.length !== 1 ? 's' : ''}`}
                icon={CheckCircle2}
                accentClass="bg-green-100 text-green-700"
                isActive={drilldown === 'paid'}
                onClick={() => toggleDrilldown('paid')}
              />
              <EarningsStatCard
                label="Jobs Completed"
                value={String(periodStats?.jobsCompletedCount ?? 0)}
                icon={Briefcase}
                accentClass="bg-primary/10 text-primary"
                isActive={drilldown === 'all'}
                onClick={() => toggleDrilldown('all')}
              />
            </div>
          )}
        </div>

        {/* Drilldown job panel */}
        {drilldown && !isLoading && (
          <JobPanel
            jobs={drilldownJobs}
            title={drilldownTitle}
            emptyText="No jobs in this category for the selected period."
          />
        )}

        {/* Lifetime block */}
        <div>
          <h2 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-3 flex items-center gap-1.5">
            <TrendingUp className="h-3.5 w-3.5" />
            Lifetime on HASI
          </h2>
          {isLoading ? (
            <Card className="animate-pulse">
              <CardContent className="p-5">
                <div className="grid sm:grid-cols-3 gap-4">
                  {[0, 1, 2].map(i => (
                    <div key={i}>
                      <div className="h-3 bg-muted rounded w-20 mb-2" />
                      <div className="h-6 bg-muted rounded w-28" />
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          ) : (
            <Card className="border-secondary/20 bg-[#EAF9F7]">
              <CardContent className="p-5">
                <div className="grid sm:grid-cols-3 gap-5">
                  <div>
                    <div className="flex items-center gap-1.5 mb-1">
                      <DollarSign className="h-3.5 w-3.5 text-secondary" />
                      <p className="text-xs font-medium text-muted-foreground">Total Earned on HASI</p>
                    </div>
                    <p className="font-display text-xl font-bold text-secondary">
                      {awg(lifetimeStats?.totalEarnedAwg ?? 0)}
                    </p>
                  </div>
                  <div>
                    <div className="flex items-center gap-1.5 mb-1">
                      <CheckCircle2 className="h-3.5 w-3.5 text-secondary" />
                      <p className="text-xs font-medium text-muted-foreground">Total Paid Jobs</p>
                    </div>
                    <p className="font-display text-xl font-bold text-secondary">
                      {lifetimeStats?.totalPaidJobs ?? 0}
                    </p>
                  </div>
                  <div>
                    <div className="flex items-center gap-1.5 mb-1">
                      <BarChart2 className="h-3.5 w-3.5 text-secondary" />
                      <p className="text-xs font-medium text-muted-foreground">Average per Paid Job</p>
                    </div>
                    <p className="font-display text-xl font-bold text-secondary">
                      {awg(lifetimeStats?.averagePerPaidJobAwg ?? 0)}
                    </p>
                  </div>
                </div>
                <p className="text-[10px] text-muted-foreground mt-4 flex items-center gap-1">
                  <Tag className="h-3 w-3 shrink-0" />
                  Lifetime figures always reflect all time and are not affected by the period selector above.
                </p>
              </CardContent>
            </Card>
          )}
        </div>

        {/* Recent job history (all jobs in period, compact) */}
        {!isLoading && allJobs.length > 0 && drilldown === null && (
          <div>
            <h2 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-3">
              All Jobs This Period · {allJobs.length}
            </h2>
            <Card>
              <CardContent className="pt-0 px-4 pb-2">
                {allJobs.map(j => <JobRow key={`${j.source}-${j.id}`} job={j} />)}
              </CardContent>
            </Card>
          </div>
        )}

        {/* Empty state */}
        {!isLoading && allJobs.length === 0 && (
          <Card className="border-dashed">
            <CardContent className="p-8 flex flex-col items-center justify-center text-center">
              <div className="h-10 w-10 rounded-xl bg-muted flex items-center justify-center mb-3">
                <TrendingUp className="h-5 w-5 text-muted-foreground" />
              </div>
              <p className="text-sm font-medium text-muted-foreground">No completed jobs in this period</p>
              <p className="text-xs text-muted-foreground mt-1">Select a different period or check back after completing jobs.</p>
            </CardContent>
          </Card>
        )}
      </div>
    </ProviderLayout>
  );
}

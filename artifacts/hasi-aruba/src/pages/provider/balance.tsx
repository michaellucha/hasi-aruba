import { ProviderLayout } from '@/components/provider-layout';
import { useGetMyBalance } from '@workspace/api-client-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useI18n } from '@/contexts/i18n-context';
import { DollarSign, TrendingDown, Briefcase, Clock, Info } from 'lucide-react';

// ─── Summary card ─────────────────────────────────────────────────────────────

function SummaryCard({
  label,
  value,
  sub,
  icon: Icon,
  highlight,
}: {
  label: string;
  value: string;
  sub?: string;
  icon: React.ElementType;
  highlight?: boolean;
}) {
  return (
    <Card className={highlight ? 'border-secondary/30 bg-[#EAF9F7]' : ''}>
      <CardContent className="p-5">
        <div className="flex items-start justify-between mb-3">
          <p className="text-xs font-medium text-muted-foreground">{label}</p>
          <div className={`h-8 w-8 rounded-lg flex items-center justify-center shrink-0 ${
            highlight ? 'bg-secondary/20 text-secondary' : 'bg-muted text-muted-foreground'
          }`}>
            <Icon className="h-4 w-4" />
          </div>
        </div>
        <div className={`font-display text-2xl font-bold mb-1 ${highlight ? 'text-secondary' : ''}`}>{value}</div>
        {sub && <p className="text-xs text-muted-foreground">{sub}</p>}
      </CardContent>
    </Card>
  );
}

// ─── Fee entry row ────────────────────────────────────────────────────────────

interface FeeEntry {
  id: string;
  entryType: string;
  amountAwg: number;
  description: string;
  isBilled: boolean;
  createdAt: string;
}

function FeeRow({ entry }: { entry: FeeEntry }) {
  const { t } = useI18n();
  const isCredit = entry.amountAwg < 0;
  return (
    <div className="flex items-center justify-between py-3 border-b last:border-0 gap-3">
      <div className="flex items-center gap-3 min-w-0">
        <div className={`h-7 w-7 rounded-lg flex items-center justify-center shrink-0 ${
          isCredit ? 'bg-green-50 text-green-700' : 'bg-muted text-muted-foreground'
        }`}>
          {isCredit ? <TrendingDown className="h-3.5 w-3.5" /> : <DollarSign className="h-3.5 w-3.5" />}
        </div>
        <div className="min-w-0">
          <p className="text-sm font-medium truncate">{entry.description}</p>
          <p className="text-xs text-muted-foreground">
            {new Date(entry.createdAt).toLocaleDateString()} ·{' '}
            {entry.isBilled
              ? <span className="text-green-600">{t('balance.billed')}</span>
              : <span className="text-amber-600">{t('balance.unbilled')}</span>}
          </p>
        </div>
      </div>
      <span className={`text-sm font-semibold shrink-0 ${isCredit ? 'text-green-600' : 'text-foreground'}`}>
        {isCredit ? '−' : '+'}AWG {Math.abs(entry.amountAwg).toFixed(2)}
      </span>
    </div>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────

export default function ProviderBalancePage() {
  const { data: balance, isLoading } = useGetMyBalance();
  const { t } = useI18n();

  const feeEntries: FeeEntry[] = (balance as any)?.feeEntries ?? [];
  const unbilledEntries = feeEntries.filter((e: FeeEntry) => !e.isBilled);
  const billedEntries = feeEntries.filter((e: FeeEntry) => e.isBilled);

  return (
    <ProviderLayout>
      <div className="space-y-6">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold">{t('provider.balance')}</h1>
          <p className="text-sm text-muted-foreground mt-1">{t('balance.subtitle')}</p>
        </div>

        {isLoading ? (
          <div className="grid sm:grid-cols-3 gap-4">
            {[0, 1, 2].map(i => (
              <Card key={i} className="animate-pulse">
                <CardContent className="p-5">
                  <div className="h-3 bg-muted rounded w-1/2 mb-3" />
                  <div className="h-7 bg-muted rounded w-3/4" />
                </CardContent>
              </Card>
            ))}
          </div>
        ) : (
          <div className="grid sm:grid-cols-3 gap-4">
            <SummaryCard
              label={t('balance.pending')}
              value={`AWG ${(balance?.pendingBalanceAwg ?? 0).toFixed(2)}`}
              sub={t('balance.pendingHint')}
              icon={DollarSign}
              highlight
            />
            <SummaryCard
              label={t('balance.unbilledFees')}
              value={`AWG ${(balance?.unbilledFeesAwg ?? 0).toFixed(2)}`}
              sub={t('balance.unbilledHint')}
              icon={TrendingDown}
            />
            <SummaryCard
              label={t('balance.completedJobs')}
              value={String(balance?.completedJobsCount ?? 0)}
              icon={Briefcase}
            />
          </div>
        )}

        {/* Info notice */}
        <div className="flex items-start gap-2 p-3 rounded-lg bg-muted/60 border border-border text-xs text-muted-foreground">
          <Info className="h-3.5 w-3.5 shrink-0 mt-0.5" />
          <span>{t('balance.notice')}</span>
        </div>

        {/* Fee history */}
        {!isLoading && feeEntries.length > 0 && (
          <div className="space-y-4">
            {unbilledEntries.length > 0 && (
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-semibold">{t('balance.unbilledItems')}</CardTitle>
                </CardHeader>
                <CardContent className="pt-0 px-4 pb-2">
                  {unbilledEntries.map((e: FeeEntry) => <FeeRow key={e.id} entry={e} />)}
                </CardContent>
              </Card>
            )}
            {billedEntries.length > 0 && (
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-semibold">{t('balance.billedItems')}</CardTitle>
                </CardHeader>
                <CardContent className="pt-0 px-4 pb-2">
                  {billedEntries.map((e: FeeEntry) => <FeeRow key={e.id} entry={e} />)}
                </CardContent>
              </Card>
            )}
          </div>
        )}

        {!isLoading && feeEntries.length === 0 && (
          <Card className="border-dashed">
            <CardContent className="p-8 flex flex-col items-center justify-center text-center">
              <div className="h-10 w-10 rounded-xl bg-muted flex items-center justify-center mb-3">
                <DollarSign className="h-5 w-5 text-muted-foreground" />
              </div>
              <p className="text-sm font-medium text-muted-foreground">{t('balance.noActivity')}</p>
            </CardContent>
          </Card>
        )}
      </div>
    </ProviderLayout>
  );
}

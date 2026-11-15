import { ProviderLayout } from '@/components/provider-layout';
import { LinkList, LinkRow, PageTitle, SectionLabel, useFmt } from '@/components/provider/coast';
import { useGetMyBalance, useGetMyProviderProfile, useGetProviderEarnings } from '@workspace/api-client-react';
import { useAuth } from '@/contexts/auth-context';
import { TrendingUp, Receipt, FileText, FileSpreadsheet, Building2, AlertCircle } from 'lucide-react';

function Figure({ label, value, hint, tone = 'navy', loading }: { label: string; value: string; hint?: string; tone?: 'navy' | 'aqua' | 'amber' | 'red'; loading?: boolean }) {
  const color = { navy: 'text-hasi-navy', aqua: 'text-hasi-aqua-ink', amber: 'text-hasi-amber-ink', red: 'text-red-700' }[tone];
  return (
    <div className="rounded-[22px_22px_22px_6px] bg-white p-5 shadow-[0_1px_0_var(--hasi-line),0_6px_18px_rgba(6,43,79,0.06)]">
      <p className="text-sm font-medium text-muted-foreground">{label}</p>
      {loading
        ? <div className="mt-2 h-8 w-32 rounded bg-muted animate-pulse motion-reduce:animate-none" aria-hidden="true" />
        : <p className={`mt-1 font-display text-[28px] font-bold leading-tight tabular-nums ${color}`}>{value}</p>}
      {hint && <p className="mt-1 text-sm text-muted-foreground">{hint}</p>}
    </div>
  );
}

/**
 * Money: one place for what the provider earned, what they owe Hasi and the invoices they send.
 * Figures come from the existing earnings and balance endpoints; each row opens the existing page.
 */
export default function ProviderMoneyPage() {
  const { t, tf, awg, date } = useFmt();
  const { token } = useAuth();
  const { data: profile } = useGetMyProviderProfile();
  const hasDirect = !!(profile as { hasDirectApproved?: boolean } | undefined)?.hasDirectApproved;
  const earnings = useGetProviderEarnings({ period: 'this_month' }, {
    request: token ? { headers: { Authorization: `Bearer ${token}` } } : undefined,
  });
  const balance = useGetMyBalance();
  const p = earnings.data?.periodStats;
  const b = balance.data;
  const overdue = b?.overdueAmountAwg ?? 0;

  return (
    <ProviderLayout>
      <PageTitle title={t('pw.money.title')} subtitle={t('pw.money.subtitle')} />

      {(earnings.isError || balance.isError) && (
        <p role="alert" className="mb-4 flex items-start gap-2 rounded-2xl bg-white px-4 py-3 text-sm shadow-[0_1px_0_var(--hasi-line)]">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" aria-hidden="true" />{t('pw.money.loadError')}
        </p>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Figure
          label={t('pw.money.earnedMonth')}
          value={awg((p?.paidAwg ?? 0) + (p?.totalToBePaidAwg ?? 0))}
          hint={p ? (p.jobsCompletedCount === 1 ? t('pw.money.earnedHint1') : tf('pw.money.earnedHint', { n: p.jobsCompletedCount })) : undefined}
          tone="aqua"
          loading={earnings.isLoading}
        />
        <Figure
          label={t('pw.money.toCollect')}
          value={awg(p?.totalToBePaidAwg ?? 0)}
          loading={earnings.isLoading}
        />
        <Figure
          label={overdue > 0 ? t('pw.money.overdue') : t('pw.money.feeMonth')}
          value={awg(overdue > 0 ? overdue : (b?.unbilledFeesAwg ?? 0))}
          hint={overdue === 0 && b?.nextStatementDate ? tf('pw.money.feeHint', { date: date(b.nextStatementDate) }) : undefined}
          tone={overdue > 0 ? 'red' : 'amber'}
          loading={balance.isLoading}
        />
      </div>

      <SectionLabel>{t('pw.money.sectionEarn')}</SectionLabel>
      <LinkList>
        <LinkRow href="/provider/earnings" icon={TrendingUp} title={t('pw.money.earnings')} hint={t('pw.money.earningsHint')} />
      </LinkList>

      <SectionLabel>{t('pw.money.sectionHasi')}</SectionLabel>
      <LinkList>
        <LinkRow href="/provider/balance" icon={Receipt} title={t('pw.money.fees')} hint={t('pw.money.feesHint')} value={b ? awg(b.unbilledFeesAwg) : undefined} />
        <LinkRow href="/provider/statements" icon={FileText} title={t('pw.money.statements')} hint={t('pw.money.statementsHint')} />
      </LinkList>

      <SectionLabel>{t('pw.money.sectionInvoices')}</SectionLabel>
      <LinkList>
        <LinkRow href="/provider/invoices" icon={FileSpreadsheet} title={t('pw.money.invoices')} hint={t('pw.money.invoicesHint')} />
        {hasDirect && <LinkRow href="/provider/direct/invoices" icon={Building2} title={t('pw.money.directInvoices')} hint={t('pw.money.directInvoicesHint')} />}
      </LinkList>
    </ProviderLayout>
  );
}

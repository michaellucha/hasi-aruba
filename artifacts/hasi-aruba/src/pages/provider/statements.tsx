import { useState, useEffect } from 'react';
import { ProviderLayout } from '@/components/provider-layout';
import { Card, CardContent } from '@/components/ui/card';
import { EmptyState } from '@/components/empty-state';
import { useAuth } from '@/contexts/auth-context';
import { useI18n } from '@/contexts/i18n-context';
import { Receipt, Calendar, DollarSign, FileDown, ExternalLink } from 'lucide-react';
import { Button } from '@/components/ui/button';

// ─── Types (matches monthlyStatementsTable schema) ────────────────────────────

interface Statement {
  id: string;
  statementNumber: string;
  periodStart: string;
  periodEnd: string;
  totalDueAwg: number;
  status: string; // draft | issued | payment_submitted | paid | overdue | disputed | cancelled
  pdfUrl: string | null;
  paidAt: string | null;
  notes: string | null;
  createdAt: string;
  paymentUrl?: string | null;
}

// ─── Status config ────────────────────────────────────────────────────────────

function StatementBadge({ status }: { status: string }) {
  const { t } = useI18n();
  const styles: Record<string, string> = {
    draft:              'bg-muted text-muted-foreground border-border',
    issued:             'bg-blue-50 text-blue-700 border-blue-200',
    payment_submitted:  'bg-amber-50 text-amber-700 border-amber-200',
    paid:               'bg-green-50 text-green-700 border-green-200',
    overdue:            'bg-red-50 text-red-700 border-red-200',
    disputed:           'bg-orange-50 text-orange-700 border-orange-200',
    cancelled:          'bg-muted text-muted-foreground/70 border-border',
  };
  const key = `statements.status.${status}`;
  const label = t(key);
  return (
    <span className={`text-[10px] px-1.5 py-0.5 rounded-full border font-semibold ${styles[status] ?? 'bg-muted border-border text-muted-foreground'}`}>
      {label !== key ? label : status}
    </span>
  );
}

// ─── Statement card ───────────────────────────────────────────────────────────

function StatementCard({ stmt }: { stmt: Statement }) {
  const { t } = useI18n();
  const { token } = useAuth();
  const periodStr = `${new Date(stmt.periodStart).toLocaleDateString()} – ${new Date(stmt.periodEnd).toLocaleDateString()}`;
  const download = async () => {
    const response = await fetch(`/api/provider/statements/${stmt.id}/pdf`, { headers: { Authorization: `Bearer ${token}` } });
    if (response.ok) { const { url } = await response.json(); window.open(url, '_blank', 'noopener,noreferrer'); }
  };

  return (
    <Card className="hover:shadow-sm transition-shadow">
      <CardContent className="p-4">
        <div className="flex items-start gap-3">
          <div className={[
            'h-9 w-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5',
            stmt.status === 'paid'
              ? 'bg-green-50 text-green-700'
              : stmt.status === 'overdue' || stmt.status === 'disputed'
              ? 'bg-red-50 text-red-600'
              : stmt.status === 'issued' || stmt.status === 'payment_submitted'
              ? 'bg-amber-50 text-amber-700'
              : 'bg-muted text-muted-foreground',
          ].join(' ')}>
            <Receipt className="h-4 w-4" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap mb-1">
              <span className="font-mono text-xs font-semibold">{stmt.statementNumber}</span>
              <StatementBadge status={stmt.status} />
            </div>
            <p className="text-xs text-muted-foreground mb-1.5 flex items-center gap-1">
              <Calendar className="h-3 w-3 shrink-0" />{periodStr}
            </p>
            <div className="flex items-center gap-3 text-sm flex-wrap">
              <span className="flex items-center gap-1 font-semibold">
                <DollarSign className="h-3.5 w-3.5 text-muted-foreground" />
                AWG {stmt.totalDueAwg.toFixed(2)}
              </span>
            </div>
            {stmt.paidAt && (
              <p className="text-xs text-muted-foreground mt-1">
                {t('statements.paidOn')} {new Date(stmt.paidAt).toLocaleDateString()}
              </p>
            )}
            {stmt.notes && (
              <p className="text-xs text-muted-foreground mt-1 italic">{stmt.notes}</p>
            )}
            {(stmt.status === 'pending_payment' || stmt.status === 'issued' || stmt.status === 'payment_submitted') && (
              <div className="flex gap-2 mt-3">
                {stmt.pdfUrl && <Button variant="outline" size="sm" onClick={download}><FileDown className="h-3.5 w-3.5 mr-1.5" /> Statement PDF</Button>}
                {stmt.paymentUrl && <Button size="sm" asChild><a href={stmt.paymentUrl} target="_blank" rel="noreferrer">Pay now <ExternalLink className="h-3.5 w-3.5 ml-1.5" /></a></Button>}
              </div>
            )}
            {stmt.status === 'paid' && stmt.pdfUrl && <Button variant="outline" size="sm" onClick={download} className="mt-3"><FileDown className="h-3.5 w-3.5 mr-1.5" /> Paid statement PDF</Button>}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

// ─── Grouping helpers ─────────────────────────────────────────────────────────

const OUTSTANDING_STATUSES = new Set(['pending_payment', 'issued', 'payment_submitted', 'overdue', 'disputed']);
const SETTLED_STATUSES = new Set(['paid', 'cancelled']);
// 'draft' is shown separately

// ─── Main page ────────────────────────────────────────────────────────────────

export default function ProviderStatementsPage() {
  const { token } = useAuth();
  const { t } = useI18n();
  const [statements, setStatements] = useState<Statement[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!token) return;
    fetch('/api/provider/statements', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => r.ok ? r.json() : [])
      .then((data: Statement[]) => setStatements(data))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [token]);

  const outstanding = statements.filter(s => OUTSTANDING_STATUSES.has(s.status));
  const settled = statements.filter(s => SETTLED_STATUSES.has(s.status));
  const drafts = statements.filter(s => s.status === 'draft');

  return (
    <ProviderLayout>
      <div className="space-y-6">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold">{t('provider.statements')}</h1>
          <p className="text-sm text-muted-foreground mt-1">{t('statements.subtitle')}</p>
        </div>

        {loading ? (
          <div className="space-y-3">
            {[0, 1].map(i => (
              <Card key={i} className="animate-pulse">
                <CardContent className="p-4">
                  <div className="flex gap-3">
                    <div className="h-9 w-9 rounded-xl bg-muted shrink-0" />
                    <div className="flex-1">
                      <div className="h-3 bg-muted rounded w-32 mb-2" />
                      <div className="h-4 bg-muted rounded w-1/2 mb-1.5" />
                      <div className="h-3 bg-muted rounded w-1/3" />
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        ) : statements.length > 0 ? (
          <div className="space-y-6">
            {outstanding.length > 0 && (
              <div>
                <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-3">
                  {t('statements.section.outstanding')} · {outstanding.length}
                </h2>
                <div className="space-y-2">
                  {outstanding.map(s => <StatementCard key={s.id} stmt={s} />)}
                </div>
              </div>
            )}
            {settled.length > 0 && (
              <div>
                <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-3">
                  {t('statements.section.settled')} · {settled.length}
                </h2>
                <div className="space-y-2">
                  {settled.map(s => <StatementCard key={s.id} stmt={s} />)}
                </div>
              </div>
            )}
            {drafts.length > 0 && (
              <div>
                <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-3">
                  {t('statements.section.drafts')} · {drafts.length}
                </h2>
                <div className="space-y-2">
                  {drafts.map(s => <StatementCard key={s.id} stmt={s} />)}
                </div>
              </div>
            )}
          </div>
        ) : (
          <EmptyState
            icon={Receipt}
            title={t('statements.empty')}
            description={t('statements.emptyDesc')}
          />
        )}
      </div>
    </ProviderLayout>
  );
}

import { useState, useEffect } from 'react';
import { ProviderLayout } from '@/components/provider-layout';
import { Card, CardContent } from '@/components/ui/card';
import { EmptyState } from '@/components/empty-state';
import { useAuth } from '@/contexts/auth-context';
import { useI18n } from '@/contexts/i18n-context';
import { FileText, Tag, MapPin, DollarSign, Clock } from 'lucide-react';

// ─── Types ────────────────────────────────────────────────────────────────────

interface ProviderResponse {
  id: string;
  requestId: string;
  responseType: string;
  status: string;
  totalClientPrice: number | null;
  createdAt: string;
  requestNumber: string | null;
  categoryName: string | null;
  areaName: string | null;
}

// ─── Badge helpers ────────────────────────────────────────────────────────────

function TypeBadge({ type }: { type: string }) {
  const { t } = useI18n();
  const label = t(`responses.type.${type}`);
  const styles: Record<string, string> = {
    quote:        'bg-[#EAF9F7] text-secondary border-secondary/30',
    inspection:   'bg-amber-50 text-amber-700 border-amber-200',
    clarification:'bg-purple-50 text-purple-700 border-purple-200',
    decline:      'bg-red-50 text-red-700 border-red-200',
  };
  return (
    <span className={`text-[10px] px-1.5 py-0.5 rounded-full border font-semibold ${styles[type] ?? 'bg-muted border-border text-muted-foreground'}`}>
      {label !== `responses.type.${type}` ? label : type}
    </span>
  );
}

function StatusBadge({ status }: { status: string }) {
  const { t } = useI18n();
  const label = t(`responses.status.${status}`);
  const styles: Record<string, string> = {
    submitted:    'bg-muted text-muted-foreground border-border',
    approved:     'bg-green-50 text-green-700 border-green-200',
    selected:     'bg-green-100 text-green-800 border-green-300 font-semibold',
    not_selected: 'bg-muted text-muted-foreground/60 border-border',
    withdrawn:    'bg-gray-50 text-gray-500 border-gray-200',
  };
  return (
    <span className={`text-[10px] px-1.5 py-0.5 rounded-full border font-medium ${styles[status] ?? 'bg-muted border-border text-muted-foreground'}`}>
      {label !== `responses.status.${status}` ? label : status}
    </span>
  );
}

// ─── Response card ────────────────────────────────────────────────────────────

function ResponseCard({ r }: { r: ProviderResponse }) {
  return (
    <Card className="hover:shadow-sm transition-shadow">
      <CardContent className="p-4">
        <div className="flex items-start gap-3">
          {/* Type indicator */}
          <div className={[
            'h-9 w-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5',
            r.status === 'selected'
              ? 'bg-green-100 text-green-700'
              : r.responseType === 'decline'
              ? 'bg-red-50 text-red-600'
              : 'bg-muted text-muted-foreground',
          ].join(' ')}>
            <FileText className="h-4 w-4" />
          </div>

          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap mb-1.5">
              {r.requestNumber && (
                <span className="font-mono text-[11px] text-muted-foreground">{r.requestNumber}</span>
              )}
              <TypeBadge type={r.responseType} />
              <StatusBadge status={r.status} />
            </div>
            <p className="text-sm font-medium text-foreground mb-1.5">
              {[r.categoryName, r.areaName].filter(Boolean).join(' · ') || 'Service Request'}
            </p>
            <div className="flex items-center flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
              {r.totalClientPrice != null && (
                <span className="flex items-center gap-1 font-medium text-foreground">
                  <DollarSign className="h-3 w-3" />AWG {r.totalClientPrice.toFixed(2)}
                </span>
              )}
              <span className="flex items-center gap-1">
                <Clock className="h-3 w-3" />{new Date(r.createdAt).toLocaleDateString()}
              </span>
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────

const STATUS_ORDER = ['selected', 'approved', 'submitted', 'not_selected', 'withdrawn'];

export default function ProviderResponsesPage() {
  const { token: authToken } = useAuth();
  const { t } = useI18n();
  const [responses, setResponses] = useState<ProviderResponse[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!authToken) return;
    fetch('/api/provider/responses', {
      headers: { Authorization: `Bearer ${authToken}` },
    })
      .then(r => r.ok ? r.json() : [])
      .then(setResponses)
      .catch(() => setResponses([]))
      .finally(() => setLoading(false));
  }, [authToken]);

  // Group by status
  const groupedMap: Record<string, ProviderResponse[]> = {};
  for (const r of responses) {
    if (!groupedMap[r.status]) groupedMap[r.status] = [];
    groupedMap[r.status].push(r);
  }
  const groups = STATUS_ORDER.filter(s => groupedMap[s]?.length)
    .map(s => ({ status: s, items: groupedMap[s] }));

  return (
    <ProviderLayout>
      <div className="space-y-6">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold">{t('responses.title')}</h1>
          <p className="text-sm text-muted-foreground mt-1">{t('responses.subtitle')}</p>
        </div>

        {loading ? (
          <div className="space-y-3">
            {[0, 1, 2].map(i => (
              <Card key={i} className="animate-pulse">
                <CardContent className="p-4">
                  <div className="flex gap-3">
                    <div className="h-9 w-9 rounded-xl bg-muted shrink-0" />
                    <div className="flex-1">
                      <div className="h-3 bg-muted rounded w-24 mb-2" />
                      <div className="h-4 bg-muted rounded w-1/2 mb-1.5" />
                      <div className="h-3 bg-muted rounded w-1/3" />
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        ) : responses.length > 0 ? (
          <div className="space-y-8">
            {groups.map(group => (
              <div key={group.status}>
                <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-3">
                  {t(`responses.status.${group.status}`)} · {group.items.length}
                </h2>
                <div className="space-y-2">
                  {group.items.map(r => <ResponseCard key={r.id} r={r} />)}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState
            icon={FileText}
            title={t('responses.empty')}
            description={t('responses.emptyDesc')}
          />
        )}
      </div>
    </ProviderLayout>
  );
}

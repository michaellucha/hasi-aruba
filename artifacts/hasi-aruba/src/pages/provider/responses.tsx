import { useState, useEffect } from 'react';
import { ProviderLayout } from '@/components/provider-layout';
import { Card, CardContent } from '@/components/ui/card';
import { EmptyState } from '@/components/empty-state';
import { useAuth } from '@/contexts/auth-context';
import { useI18n } from '@/contexts/i18n-context';
import { FileText } from 'lucide-react';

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

// ─── Response type badge ──────────────────────────────────────────────────────

function TypeBadge({ type }: { type: string }) {
  const { t } = useI18n();
  const label = t(`responses.type.${type}`);
  const styles: Record<string, string> = {
    quote: 'bg-blue-50 text-blue-700 border-blue-200',
    inspection: 'bg-amber-50 text-amber-700 border-amber-200',
    clarification: 'bg-purple-50 text-purple-700 border-purple-200',
    decline: 'bg-red-50 text-red-700 border-red-200',
  };
  return (
    <span className={`text-xs px-1.5 py-0.5 rounded-full border font-medium ${styles[type] ?? 'bg-muted border-border text-muted-foreground'}`}>
      {label !== `responses.type.${type}` ? label : type}
    </span>
  );
}

// ─── Status badge ─────────────────────────────────────────────────────────────

function StatusBadge({ status }: { status: string }) {
  const { t } = useI18n();
  const label = t(`responses.status.${status}`);
  const styles: Record<string, string> = {
    submitted: 'bg-muted text-muted-foreground border-border',
    approved: 'bg-green-50 text-green-700 border-green-200',
    selected: 'bg-emerald-100 text-emerald-800 border-emerald-300 font-semibold',
    not_selected: 'bg-muted text-muted-foreground/60 border-border',
    withdrawn: 'bg-gray-50 text-gray-500 border-gray-200',
  };
  return (
    <span className={`text-xs px-1.5 py-0.5 rounded-full border ${styles[status] ?? 'bg-muted border-border text-muted-foreground'}`}>
      {label !== `responses.status.${status}` ? label : status}
    </span>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────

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

  return (
    <ProviderLayout>
      <div className="space-y-6">
        <h1 className="font-display text-3xl font-bold">{t('responses.title')}</h1>

        {loading ? (
          <div className="space-y-3">
            {[0, 1, 2].map(i => (
              <Card key={i} className="animate-pulse">
                <CardContent className="p-4">
                  <div className="h-3 bg-muted rounded w-24 mb-2"></div>
                  <div className="h-4 bg-muted rounded w-1/2 mb-1"></div>
                  <div className="h-3 bg-muted rounded w-1/3"></div>
                </CardContent>
              </Card>
            ))}
          </div>
        ) : responses.length > 0 ? (
          <div className="space-y-3">
            {responses.map(r => (
              <Card key={r.id}>
                <CardContent className="p-4 flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 mb-1 flex-wrap">
                      {r.requestNumber && (
                        <span className="font-mono text-xs text-muted-foreground">{r.requestNumber}</span>
                      )}
                      <TypeBadge type={r.responseType} />
                    </div>
                    <p className="text-sm font-medium truncate">
                      {[r.categoryName, r.areaName].filter(Boolean).join(' · ') || 'Service Request'}
                    </p>
                    <div className="flex items-center gap-3 mt-1 flex-wrap">
                      <StatusBadge status={r.status} />
                      {r.totalClientPrice != null && (
                        <span className="text-xs text-muted-foreground">AWG {r.totalClientPrice.toFixed(2)}</span>
                      )}
                      <span className="text-xs text-muted-foreground">
                        {new Date(r.createdAt).toLocaleDateString()}
                      </span>
                    </div>
                  </div>
                </CardContent>
              </Card>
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

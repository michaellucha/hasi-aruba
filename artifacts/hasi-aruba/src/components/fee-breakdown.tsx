import { Lock } from 'lucide-react';
import { useI18n } from '@/contexts/i18n-context';

export interface FeePreviewData {
  laborAmount: number;
  hasiFee: number;
  providerReceives: number;
  foundingDiscount?: number;
  isFoundingProvider?: boolean;
}

interface FeeBreakdownProps {
  laborAmount: number | null;
  hasiFee: number | null;
  providerReceives: number | null;
  locked: boolean;
  loading?: boolean;
  foundingDiscount?: number | null;
  isFoundingProvider?: boolean | null;
}

export function FeeBreakdown({
  laborAmount,
  hasiFee,
  providerReceives,
  locked,
  loading = false,
  foundingDiscount,
  isFoundingProvider,
}: FeeBreakdownProps) {
  const { t } = useI18n();

  if (loading) {
    return (
      <div className="mt-2 rounded-lg bg-muted/40 animate-pulse h-[72px]" />
    );
  }

  if (laborAmount == null || hasiFee == null || providerReceives == null) {
    return null;
  }

  return (
    <div className="mt-2 rounded-lg border bg-emerald-50/50 border-emerald-100 px-3 py-2.5 space-y-1.5 text-sm">
      {/* Labour amount */}
      <div className="flex justify-between text-muted-foreground">
        <span>{t('provider.fee.laborAmount')}</span>
        <span>AWG {laborAmount.toFixed(2)}</span>
      </div>

      {/* Hasi fee */}
      <div className="flex justify-between text-muted-foreground">
        <span className="flex items-center gap-1">
          {t('provider.fee.hasiFee')}
          {locked && <Lock className="h-3 w-3 text-muted-foreground/60" aria-label={t('provider.fee.locked')} />}
        </span>
        <span>&#8722; AWG {hasiFee.toFixed(2)}</span>
      </div>

      {/* Founding discount (only if applicable) */}
      {isFoundingProvider && foundingDiscount != null && foundingDiscount > 0 && (
        <div className="flex justify-between text-emerald-700 text-xs">
          <span>Founding provider discount</span>
          <span>&#8722; AWG {foundingDiscount.toFixed(2)}</span>
        </div>
      )}

      {/* You receive */}
      <div className="flex justify-between font-semibold text-base text-emerald-700 border-t border-emerald-100 pt-1.5">
        <span>{t('provider.fee.youReceive')}</span>
        <span>AWG {providerReceives.toFixed(2)}</span>
      </div>
    </div>
  );
}

/**
 * Fetches a fee breakdown preview from the API.
 * Requires a provider JWT token — all /api/provider routes use Bearer auth.
 */
export async function fetchFeePreview(
  amount: number,
  type: 'normal' | 'direct',
  signal?: AbortSignal,
  token?: string | null,
): Promise<FeePreviewData | null> {
  try {
    const headers: Record<string, string> = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await fetch(
      `/api/provider/fee-preview?amount=${encodeURIComponent(amount)}&type=${type}`,
      { signal, headers },
    );
    if (!res.ok) return null;
    return (await res.json()) as FeePreviewData;
  } catch {
    return null;
  }
}

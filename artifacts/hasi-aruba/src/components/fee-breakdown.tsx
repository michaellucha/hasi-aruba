import { Lock, Info } from 'lucide-react';
import { useI18n } from '@/contexts/i18n-context';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';

const WHY_FEE_TEXT =
  'HASI invests in marketing to bring new customers and job opportunities to providers. The service fee also helps operate and improve the platform, coordinate jobs, provide support, and keep HASI available for customers and providers.';

export interface FeePreviewData {
  laborAmount: number;
  hasiFee: number;
  providerReceives: number;
  foundingDiscount?: number;
  isFoundingProvider?: boolean;
  tierLabel?: string;
  foundingJobsRemaining?: number;
}

interface FeeBreakdownProps {
  laborAmount: number | null;
  hasiFee: number | null;
  providerReceives: number | null;
  locked: boolean;
  loading?: boolean;
  foundingDiscount?: number | null;
  isFoundingProvider?: boolean | null;
  /** 'direct' = HASI Direct assignment, 'marketplace' = public/marketplace job */
  variant?: 'direct' | 'marketplace';
  /** Direct only: total receipts/materials amount (excluded from the fee base) */
  materialsAmount?: number | null;
  /** Actual fee rule that applied, e.g. "Direct 7.5%" or "10% of client price" */
  tierLabel?: string | null;
  /** Remaining fee-free jobs for founding providers (including this one) */
  foundingJobsRemaining?: number | null;
}

/** Format the API tier label into a clean provider-facing sub-line. */
function formatTierSubline(
  raw: string | null | undefined,
  variant?: 'direct' | 'marketplace',
): string | null {
  if (!raw) return null;

  if (variant === 'direct') {
    // Strip the "Direct " prefix the API adds
    const base = raw.replace(/^Direct\s+/i, '');
    // "10% (min AWG 3)" → "10% of labour only (min AWG 3)"
    // "7.5% — capped at AWG 50" → "7.5% of labour only · max AWG 50"
    // "7.5%" → "7.5% of labour only"
    // "AWG 7.50 flat" → "AWG 7.50 flat · labour only"
    return base
      .replace(/^(\d+\.?\d*%)$/, '$1 of labour only')
      .replace(/(\d+\.?\d*%) \(min AWG/, '$1 of labour only (min AWG')
      .replace(/(\d+\.?\d*%) — capped at AWG (\S+)/, '$1 of labour only · max AWG $2')
      .replace(/^(AWG [\d.]+ flat)$/, '$1 · labour only');
  }

  if (variant === 'marketplace') {
    // "10% of client price" → "10% Marketplace service fee"
    // "AWG 10.00 flat fee" → "AWG 10.00 flat · Marketplace"
    return raw
      .replace(' of client price', ' Marketplace service fee')
      .replace(' flat fee', ' flat · Marketplace');
  }

  return raw;
}

export function FeeBreakdown({
  laborAmount,
  hasiFee,
  providerReceives,
  locked,
  loading = false,
  foundingDiscount,
  isFoundingProvider,
  variant,
  materialsAmount,
  tierLabel,
  foundingJobsRemaining,
}: FeeBreakdownProps) {
  const { t } = useI18n();

  if (loading) {
    return <div className="mt-2 rounded-lg bg-muted/40 animate-pulse h-[72px]" />;
  }

  if (laborAmount == null || hasiFee == null || providerReceives == null) {
    return null;
  }

  const isFoundingWaived = isFoundingProvider && foundingDiscount != null && foundingDiscount > 0;
  const subline = formatTierSubline(tierLabel, variant);
  const showMaterials = variant === 'direct' && materialsAmount != null && materialsAmount > 0;
  const effectiveHasiFee = Math.max(0, hasiFee - (foundingDiscount ?? 0));
  const effectiveProviderReceives = laborAmount - effectiveHasiFee;

  // "foundingJobsRemaining" from the API counts the current job as one of the remaining.
  // So remaining - 1 = jobs still available after this one.
  const freeJobsAfterThis = foundingJobsRemaining != null ? foundingJobsRemaining - 1 : null;

  const labourLabel =
    variant === 'direct' ? 'Labour' :
    variant === 'marketplace' ? 'Client total' :
    t('provider.fee.laborAmount');

  return (
    <div className="mt-2 rounded-lg border bg-emerald-50/50 border-emerald-100 px-3 py-2.5 space-y-1.5 text-sm">

      {/* Labour / client total */}
      <div className="flex justify-between text-muted-foreground">
        <span>{labourLabel}</span>
        <span>AWG {laborAmount.toFixed(2)}</span>
      </div>

      {/* Materials row — Direct only, when receipts exist */}
      {showMaterials && (
        <div className="flex justify-between text-muted-foreground">
          <span>Materials</span>
          <span>AWG {(materialsAmount as number).toFixed(2)}</span>
        </div>
      )}

      {/* HASI Service Fee */}
      <div className="flex justify-between text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <span className="flex items-center gap-1">
            {t('provider.fee.hasiFee')}
            {locked && (
              <Lock className="h-3 w-3 text-muted-foreground/60" aria-label={t('provider.fee.locked')} />
            )}
          </span>
          {/* ⓘ Why this fee? */}
          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                className="inline-flex items-center gap-0.5 text-xs text-muted-foreground/60 hover:text-primary transition-colors"
                aria-label="Why this fee?"
              >
                <Info className="h-3.5 w-3.5" />
                <span className="hidden sm:inline leading-none">Why?</span>
              </button>
            </PopoverTrigger>
            <PopoverContent className="w-72 text-sm" side="top" align="start">
              <p className="font-semibold mb-1.5">Why this fee?</p>
              <p className="text-muted-foreground text-xs leading-relaxed">{WHY_FEE_TEXT}</p>
            </PopoverContent>
          </Popover>
        </span>
        <span>&#8722; AWG {effectiveHasiFee.toFixed(2)}</span>
      </div>

      {/* Tier sub-line — actual rule that applies */}
      {subline && (
        <p className="text-xs text-muted-foreground/70 leading-tight">
          {subline}
        </p>
      )}

      {/* Materials excluded ✓ — Direct only */}
      {variant === 'direct' && (
        <p className="text-xs text-emerald-600 flex items-center gap-1">
          <span>✓</span>
          <span>Materials excluded</span>
        </p>
      )}

      {/* Founding Provider waiver */}
      {isFoundingWaived && (
        <div className="rounded-md bg-emerald-100/70 border border-emerald-200 px-2.5 py-2 text-xs space-y-0.5">
          <p className="font-semibold text-emerald-800">Founding Provider benefit</p>
          <p className="text-emerald-700">Service fee waived for this job (AWG {foundingDiscount!.toFixed(2)}).</p>
          {freeJobsAfterThis != null && freeJobsAfterThis > 0 && (
            <p className="text-emerald-600">
              {freeJobsAfterThis} fee-free job{freeJobsAfterThis !== 1 ? 's' : ''} remaining after this one.
            </p>
          )}
          {freeJobsAfterThis === 0 && (
            <p className="text-emerald-600">This is your last fee-free job.</p>
          )}
        </div>
      )}

      {/* You receive */}
      <div className="flex justify-between font-semibold text-base text-emerald-700 border-t border-emerald-100 pt-1.5">
        <span>{t('provider.fee.youReceive')}</span>
        <span>AWG {effectiveProviderReceives.toFixed(2)}</span>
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

import { useState, useEffect, useCallback } from 'react';
import { AdminLayout } from '@/components/admin-layout';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { useAuth } from '@/contexts/auth-context';
import { Loader2, Save, Calculator, DollarSign } from 'lucide-react';

interface PricingTier {
  id: string;
  minAwg: number;
  maxAwg: number | null;
  feeType: 'flat' | 'percentage';
  feeValue: number;
  sortOrder: number;
}

interface TierRow {
  minAwg: string;
  maxAwg: string;
  feeType: 'flat' | 'percentage';
  feeValue: string;
  sortOrder: string;
}

interface PricingBreakdown {
  clientPrice: number;
  hasiFee: number;
  providerEarnings: number;
  foundingDiscount: number;
  amountDueToHasi: number;
  isFoundingProvider: boolean;
  foundingJobsRemaining: number;
  tierLabel: string;
}

function tierToRow(t: PricingTier): TierRow {
  return {
    minAwg: String(t.minAwg),
    maxAwg: t.maxAwg != null ? String(t.maxAwg) : '',
    feeType: t.feeType,
    feeValue: String(t.feeValue),
    sortOrder: String(t.sortOrder),
  };
}

export default function AdminPricingPage() {
  const { token } = useAuth();
  const [tiers, setTiers] = useState<TierRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [saveSuccess, setSaveSuccess] = useState(false);

  // Calculator
  const [calcAmount, setCalcAmount] = useState('');
  const [calcMode, setCalcMode] = useState<'client_price' | 'desired_net'>('client_price');
  const [calcResult, setCalcResult] = useState<PricingBreakdown | null>(null);
  const [calcLoading, setCalcLoading] = useState(false);
  const [calcError, setCalcError] = useState('');

  const fetchTiers = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/pricing/tiers');
      if (res.ok) {
        const data: PricingTier[] = await res.json();
        setTiers(data.map(tierToRow));
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchTiers(); }, [fetchTiers]);

  const updateTier = (idx: number, field: keyof TierRow, value: string) => {
    setTiers(prev => prev.map((t, i) => i === idx ? { ...t, [field]: value } : t));
  };

  const validateTiers = (): string | null => {
    if (tiers.length === 0) return 'At least one tier is required.';

    const parsed = tiers.map((t, i) => ({
      idx: i + 1,
      minAwg: Number(t.minAwg),
      maxAwg: t.maxAwg !== '' ? Number(t.maxAwg) : null,
      feeType: t.feeType,
      feeValue: Number(t.feeValue),
    }));

    for (const t of parsed) {
      if (!isFinite(t.minAwg) || t.minAwg < 0) return `Tier ${t.idx}: Min AWG must be a non-negative number.`;
      if (!isFinite(t.feeValue) || t.feeValue < 0) return `Tier ${t.idx}: Fee value must be non-negative.`;
      if (t.feeType === 'percentage' && t.feeValue > 100) return `Tier ${t.idx}: Percentage cannot exceed 100.`;
      if (t.maxAwg !== null) {
        if (!isFinite(t.maxAwg) || t.maxAwg <= t.minAwg)
          return `Tier ${t.idx}: Max AWG must be greater than Min AWG.`;
      }
    }

    const openEnded = parsed.filter(t => t.maxAwg === null);
    if (openEnded.length === 0) return 'One tier must have no upper bound (the top tier).';
    if (openEnded.length > 1) return 'Only one tier can have no upper bound.';

    const sorted = [...parsed].sort((a, b) => a.minAwg - b.minAwg);
    if (sorted[sorted.length - 1].maxAwg !== null)
      return 'The open-ended (no max) tier must have the highest min value.';

    for (let i = 0; i < sorted.length - 1; i++) {
      const curr = sorted[i];
      const next = sorted[i + 1];
      if (curr.maxAwg === null) return 'Only the last tier can have no upper bound.';
      if (Math.abs(curr.maxAwg - next.minAwg) > 0.001)
        return `Gap or overlap: tier ending at ${curr.maxAwg} vs tier starting at ${next.minAwg}.`;
    }

    return null;
  };

  const saveTiers = async () => {
    const validationError = validateTiers();
    if (validationError) { setSaveError(validationError); return; }

    setSaving(true);
    setSaveError('');
    setSaveSuccess(false);
    try {
      const parsed = tiers.map((t, i) => ({
        minAwg: Number(t.minAwg),
        maxAwg: t.maxAwg !== '' ? Number(t.maxAwg) : undefined,
        feeType: t.feeType,
        feeValue: Number(t.feeValue),
        sortOrder: t.sortOrder !== '' ? Number(t.sortOrder) : i,
      }));
      const res = await fetch('/api/pricing/tiers', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ tiers: parsed }),
      });
      if (res.ok) {
        const updated: PricingTier[] = await res.json();
        setTiers(updated.map(tierToRow));
        setSaveSuccess(true);
        setTimeout(() => setSaveSuccess(false), 3000);
      } else {
        const err = await res.json();
        setSaveError(err.error ?? 'Save failed');
      }
    } finally {
      setSaving(false);
    }
  };

  const runCalculator = async (e: React.FormEvent) => {
    e.preventDefault();
    setCalcLoading(true);
    setCalcError('');
    setCalcResult(null);
    try {
      const body = calcMode === 'client_price'
        ? { mode: 'client_price', clientPrice: Number(calcAmount) }
        : { mode: 'desired_net', desiredProviderNet: Number(calcAmount) };
      const res = await fetch('/api/pricing/calculate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (res.ok) {
        setCalcResult(await res.json());
      } else {
        const err = await res.json();
        setCalcError(err.error ?? 'Calculation failed');
      }
    } finally {
      setCalcLoading(false);
    }
  };

  return (
    <AdminLayout>
      <div className="space-y-8">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div>
            <h1 className="font-display text-3xl font-bold">Pricing Tiers</h1>
            <p className="text-muted-foreground text-sm mt-1">
              Edit fee tiers in-line, then click Save. Changes apply to all new job calculations immediately.
            </p>
          </div>
          <Button onClick={saveTiers} disabled={saving || loading}>
            {saving ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Save className="h-4 w-4 mr-2" />}
            Save Tiers
          </Button>
        </div>

        {saveError && (
          <div className="rounded-lg bg-destructive/10 border border-destructive/20 px-4 py-3 text-sm text-destructive">
            {saveError}
          </div>
        )}
        {saveSuccess && (
          <div className="rounded-lg bg-green-50 border border-green-200 px-4 py-3 text-sm text-green-700">
            Pricing tiers saved successfully.
          </div>
        )}

        {/* Tiers table */}
        {loading ? (
          <div className="flex items-center justify-center py-16">
            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
          </div>
        ) : (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Fee Schedule</CardTitle>
              <CardDescription>
                Leave Max AWG blank for the top tier (no upper limit). Fee Type: <strong>flat</strong> = fixed AWG amount,{' '}
                <strong>percentage</strong> = % of client price.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-muted/40">
                      <th className="px-4 py-3 text-left font-medium text-muted-foreground">Min AWG</th>
                      <th className="px-4 py-3 text-left font-medium text-muted-foreground">Max AWG</th>
                      <th className="px-4 py-3 text-left font-medium text-muted-foreground">Fee Type</th>
                      <th className="px-4 py-3 text-left font-medium text-muted-foreground">Fee Value</th>
                      <th className="px-4 py-3 text-left font-medium text-muted-foreground">Sort</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {tiers.map((tier, i) => (
                      <tr key={i} className="hover:bg-muted/20">
                        <td className="px-4 py-2">
                          <Input
                            type="number"
                            min={0}
                            value={tier.minAwg}
                            onChange={e => updateTier(i, 'minAwg', e.target.value)}
                            className="h-8 text-sm w-28"
                          />
                        </td>
                        <td className="px-4 py-2">
                          <Input
                            type="number"
                            min={0}
                            value={tier.maxAwg}
                            onChange={e => updateTier(i, 'maxAwg', e.target.value)}
                            placeholder="No limit"
                            className="h-8 text-sm w-28"
                          />
                        </td>
                        <td className="px-4 py-2">
                          <select
                            value={tier.feeType}
                            onChange={e => updateTier(i, 'feeType', e.target.value as 'flat' | 'percentage')}
                            className="h-8 text-sm rounded-md border border-input bg-background px-2 focus:outline-none focus:ring-2 focus:ring-ring"
                          >
                            <option value="flat">Flat (AWG)</option>
                            <option value="percentage">Percentage (%)</option>
                          </select>
                        </td>
                        <td className="px-4 py-2">
                          <div className="flex items-center gap-1">
                            <Input
                              type="number"
                              min={0}
                              step={0.1}
                              value={tier.feeValue}
                              onChange={e => updateTier(i, 'feeValue', e.target.value)}
                              className="h-8 text-sm w-24"
                            />
                            <span className="text-muted-foreground text-xs">
                              {tier.feeType === 'flat' ? 'AWG' : '%'}
                            </span>
                          </div>
                        </td>
                        <td className="px-4 py-2">
                          <Input
                            type="number"
                            value={tier.sortOrder}
                            onChange={e => updateTier(i, 'sortOrder', e.target.value)}
                            className="h-8 text-sm w-16"
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="px-4 py-3 border-t">
                <Button size="sm" onClick={saveTiers} disabled={saving}>
                  {saving ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <Save className="h-3.5 w-3.5 mr-1.5" />}
                  Save Tiers
                </Button>
              </div>
            </CardContent>
          </Card>
        )}

        {/* Pricing Calculator */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Calculator className="h-5 w-5" />
              Live Pricing Calculator
            </CardTitle>
            <CardDescription>
              Test how the current fee schedule applies to a given amount.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={runCalculator} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
                <div className="space-y-1">
                  <Label>Mode</Label>
                  <select
                    value={calcMode}
                    onChange={e => { setCalcMode(e.target.value as 'client_price' | 'desired_net'); setCalcResult(null); }}
                    className="w-full h-10 rounded-md border border-input bg-background px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                  >
                    <option value="client_price">Client pays this amount</option>
                    <option value="desired_net">Provider wants this net</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <Label>Amount (AWG)</Label>
                  <Input
                    type="number"
                    min={0}
                    step={0.01}
                    value={calcAmount}
                    onChange={e => setCalcAmount(e.target.value)}
                    placeholder="e.g. 500"
                    required
                  />
                </div>
                <Button type="submit" disabled={calcLoading}>
                  {calcLoading && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                  Calculate
                </Button>
              </div>

              {calcError && (
                <p className="text-sm text-destructive">{calcError}</p>
              )}

              {calcResult && (
                <div className="mt-4 grid grid-cols-2 sm:grid-cols-3 gap-4">
                  {[
                    { label: 'Client Pays', value: `AWG ${calcResult.clientPrice.toFixed(2)}`, highlight: false },
                    { label: 'HASI Service Fee', value: `AWG ${calcResult.hasiFee.toFixed(2)}`, highlight: true },
                    { label: 'Provider Earns', value: `AWG ${calcResult.providerEarnings.toFixed(2)}`, highlight: false },
                    { label: 'Amount Due to Hasi', value: `AWG ${calcResult.amountDueToHasi.toFixed(2)}`, highlight: false },
                  ].map(({ label, value, highlight }) => (
                    <div key={label} className={`rounded-lg border p-4 ${highlight ? 'border-primary/30 bg-primary/5' : 'bg-muted/30'}`}>
                      <p className="text-xs text-muted-foreground mb-1">{label}</p>
                      <p className="text-xl font-bold font-mono">{value}</p>
                    </div>
                  ))}
                  <div className="col-span-2 sm:col-span-3 text-xs text-muted-foreground space-y-1">
                    <p>Tier applied: <strong>{calcResult.tierLabel}</strong></p>
                    {calcResult.foundingDiscount > 0 && (
                      <p className="text-green-600">
                        ✓ Founding provider discount: AWG {calcResult.foundingDiscount.toFixed(2)} waived
                        {calcResult.foundingJobsRemaining > 0 && ` · ${calcResult.foundingJobsRemaining} free jobs remaining`}
                      </p>
                    )}
                  </div>
                </div>
              )}
            </form>
          </CardContent>
        </Card>
      </div>
    </AdminLayout>
  );
}

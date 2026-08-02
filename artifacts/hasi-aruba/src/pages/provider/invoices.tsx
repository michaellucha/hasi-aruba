import { useState, useEffect } from 'react';
import { ProviderLayout } from '@/components/provider-layout';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { EmptyState } from '@/components/empty-state';
import { useAuth } from '@/contexts/auth-context';
import { useI18n } from '@/contexts/i18n-context';
import { useToast } from '@/hooks/use-toast';
import { FileSpreadsheet, Plus, Trash2, Loader2, AlertCircle, CheckCircle2, ChevronRight, DollarSign } from 'lucide-react';
import { HasiAssistPanel } from '@/components/hasi-assist/HasiAssistPanel';

// ─── Types ────────────────────────────────────────────────────────────────────

interface Invoice {
  id: string;
  invoiceNumber: string;
  status: string;
  customerName: string | null;
  totalAmount: number;
  balanceDue: number;
  invoiceDate: string | null;
  createdAt: string;
  generationFeeCharged: boolean;
}

interface LineItem { description: string; quantity: string; unitPrice: string }

// ─── Invoice status badge ─────────────────────────────────────────────────────

function InvoiceBadge({ status }: { status: string }) {
  const { t } = useI18n();
  const styles: Record<string, string> = {
    draft:     'bg-muted text-muted-foreground border-border',
    generated: 'bg-green-50 text-green-700 border-green-200',
    paid:      'bg-[#EAF9F7] text-secondary border-secondary/30',
    cancelled: 'bg-red-50 text-red-600 border-red-200',
  };
  return (
    <span className={`text-[10px] px-1.5 py-0.5 rounded-full border font-semibold ${styles[status] ?? 'bg-muted border-border text-muted-foreground'}`}>
      {t(`invoices.status.${status}`) !== `invoices.status.${status}` ? t(`invoices.status.${status}`) : status}
    </span>
  );
}

// ─── Invoice list card ────────────────────────────────────────────────────────

function InvoiceListCard({ invoice, onGenerate, generating }: {
  invoice: Invoice;
  onGenerate: (id: string) => void;
  generating: boolean;
}) {
  const { t } = useI18n();
  return (
    <Card className="hover:shadow-sm transition-shadow">
      <CardContent className="p-4">
        <div className="flex items-start gap-3">
          <div className={`h-9 w-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
            invoice.status === 'generated' || invoice.status === 'paid'
              ? 'bg-green-50 text-green-700'
              : 'bg-muted text-muted-foreground'
          }`}>
            <FileSpreadsheet className="h-4 w-4" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap mb-1">
              <span className="font-mono text-xs font-semibold">{invoice.invoiceNumber}</span>
              <InvoiceBadge status={invoice.status} />
            </div>
            {invoice.customerName && (
              <p className="text-sm font-medium text-foreground mb-1">{invoice.customerName}</p>
            )}
            <div className="flex items-center gap-3 text-xs text-muted-foreground flex-wrap">
              <span className="font-semibold text-foreground">AWG {invoice.totalAmount.toFixed(2)}</span>
              {invoice.invoiceDate && (
                <span>{new Date(invoice.invoiceDate).toLocaleDateString()}</span>
              )}
            </div>
          </div>
          {invoice.status === 'draft' && (
            <Button
              size="sm"
              variant="outline"
              className="shrink-0 h-7 text-xs"
              onClick={() => onGenerate(invoice.id)}
              disabled={generating}
            >
              {generating ? <Loader2 className="h-3 w-3 animate-spin" /> : t('invoices.generate')}
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

// ─── Create invoice form ──────────────────────────────────────────────────────

function CreateInvoiceForm({ onCreated }: { onCreated: () => void }) {
  const { token } = useAuth();
  const { t } = useI18n();
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const [items, setItems] = useState<LineItem[]>([
    { description: '', quantity: '1', unitPrice: '' },
  ]);
  const [customerName, setCustomerName] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [customerWhatsapp, setCustomerWhatsapp] = useState('');
  const [description, setDescription] = useState('');
  const [invoiceDate, setInvoiceDate] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [notes, setNotes] = useState('');

  const setItemField = (idx: number, field: keyof LineItem, val: string) =>
    setItems(prev => prev.map((it, i) => i === idx ? { ...it, [field]: val } : it));
  const addItem = () => setItems(prev => [...prev, { description: '', quantity: '1', unitPrice: '' }]);
  const removeItem = (idx: number) => setItems(prev => prev.filter((_, i) => i !== idx));

  const subtotal = items.reduce((s, it) => s + ((Number(it.quantity) || 0) * (Number(it.unitPrice) || 0)), 0);

  const handleSubmit = async () => {
    if (!token || !customerName.trim()) return;
    const validItems = items
      .filter(it => it.description.trim() && it.unitPrice !== '')
      .map(it => ({ description: it.description, quantity: Number(it.quantity) || 1, unitPrice: Number(it.unitPrice) || 0 }));
    if (validItems.length === 0) {
      toast({ title: t('invoices.error.noItems'), variant: 'destructive' });
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/provider/invoices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          customerName: customerName.trim(),
          customerEmail: customerEmail.trim() || undefined,
          customerWhatsapp: customerWhatsapp.trim() || undefined,
          description: description.trim() || undefined,
          invoiceDate: invoiceDate || undefined,
          dueDate: dueDate || undefined,
          notes: notes.trim() || undefined,
          items: validItems,
        }),
      });
      if (!res.ok) throw new Error('Failed to create invoice');
      toast({ title: t('invoices.created') });
      onCreated();
    } catch {
      toast({ title: t('common.error'), variant: 'destructive' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader className="pb-4">
        <CardTitle className="text-base">{t('invoices.create')}</CardTitle>
        {/* Fee notice */}
        <div className="flex items-start gap-2 p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800 mt-1">
          <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
          <span>{t('invoices.feeNotice')}</span>
        </div>
      </CardHeader>
      <CardContent className="space-y-5">
        {/* Customer info */}
        <div className="grid sm:grid-cols-3 gap-4">
          <div className="sm:col-span-3">
            <Label htmlFor="customerName">{t('invoices.field.customerName')} *</Label>
            <Input
              id="customerName"
              className="mt-1"
              placeholder={t('invoices.field.customerName.placeholder')}
              value={customerName}
              onChange={e => setCustomerName(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="custEmail">{t('invoices.field.customerEmail')}</Label>
            <Input id="custEmail" className="mt-1" type="email" value={customerEmail} onChange={e => setCustomerEmail(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="custWa">{t('invoices.field.customerWhatsapp')}</Label>
            <Input id="custWa" className="mt-1" value={customerWhatsapp} onChange={e => setCustomerWhatsapp(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="invDate">{t('invoices.field.invoiceDate')}</Label>
            <Input id="invDate" className="mt-1" type="date" value={invoiceDate} onChange={e => setInvoiceDate(e.target.value)} />
          </div>
        </div>

        {/* Description */}
        <div>
          <Label htmlFor="desc">{t('invoices.field.description')}</Label>
          <Input
            id="desc"
            className="mt-1"
            placeholder={t('invoices.field.description.placeholder')}
            value={description}
            onChange={e => setDescription(e.target.value)}
          />
          <div className="mt-2">
            <HasiAssistPanel
              endpoint="invoice-description"
              featureFlag="assistCompletionEnabled"
              buttonLabel="Improve invoice description / Mejorar descripción de factura"
              notesPlaceholder="Describe the work done for this invoice… / Describe el trabajo realizado para esta factura…"
              onApprove={text => setDescription(text)}
              extractText={draft => {
                const d = draft as { lineItems: Array<{ description: string }>; notes: string };
                if (d.lineItems?.length) return d.lineItems.map((li) => li.description).join('\n');
                return d.notes ?? '';
              }}
              showTranslate
            />
          </div>
        </div>

        {/* Line items */}
        <div>
          <Label>{t('invoices.field.lineItems')}</Label>
          <div className="mt-2 space-y-2">
            {items.map((it, idx) => (
              <div key={idx} className="grid grid-cols-[1fr_56px_80px_auto] gap-1.5 items-center">
                <Input
                  placeholder={t('invoices.field.item.description')}
                  value={it.description}
                  onChange={e => setItemField(idx, 'description', e.target.value)}
                />
                <Input
                  type="number"
                  min="1"
                  placeholder={t('invoices.field.item.qty')}
                  value={it.quantity}
                  onChange={e => setItemField(idx, 'quantity', e.target.value)}
                  className="text-center"
                />
                <Input
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder={t('invoices.field.item.price')}
                  value={it.unitPrice}
                  onChange={e => setItemField(idx, 'unitPrice', e.target.value)}
                />
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-9 w-9 shrink-0"
                  onClick={() => removeItem(idx)}
                  disabled={items.length === 1}
                >
                  <Trash2 className="h-4 w-4 text-muted-foreground" />
                </Button>
              </div>
            ))}
          </div>
          <Button variant="outline" size="sm" className="mt-2 gap-1 text-xs h-8" onClick={addItem}>
            <Plus className="h-3 w-3" />{t('invoices.addItem')}
          </Button>

          {subtotal > 0 && (
            <div className="mt-3 p-3 rounded-lg bg-muted/50 flex justify-between items-center text-sm font-semibold">
              <span>{t('invoices.field.total')}</span>
              <span>AWG {subtotal.toFixed(2)}</span>
            </div>
          )}
        </div>

        {/* Notes */}
        <div>
          <Label htmlFor="invNotes">{t('invoices.field.notes')}</Label>
          <Textarea
            id="invNotes"
            className="mt-1"
            rows={2}
            placeholder={t('invoices.field.notes.placeholder')}
            value={notes}
            onChange={e => setNotes(e.target.value)}
          />
        </div>

        <Button
          className="w-full"
          onClick={handleSubmit}
          disabled={saving || !customerName.trim()}
        >
          {saving ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
          {t('invoices.saveDraft')}
        </Button>
      </CardContent>
    </Card>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────

export default function ProviderInvoicesPage() {
  const { token } = useAuth();
  const { t } = useI18n();
  const { toast } = useToast();
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [generating, setGenerating] = useState<string | null>(null);

  const load = () => {
    if (!token) return;
    fetch('/api/provider/invoices', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => r.ok ? r.json() : [])
      .then(setInvoices)
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(() => { load(); }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleGenerate = async (id: string) => {
    if (!token) return;
    setGenerating(id);
    try {
      const res = await fetch(`/api/provider/invoices/${id}/generate`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Failed');
      toast({ title: data.message ?? t('invoices.generated') });
      load();
    } catch (e) {
      toast({ title: e instanceof Error ? e.message : t('common.error'), variant: 'destructive' });
    } finally {
      setGenerating(null);
    }
  };

  return (
    <ProviderLayout>
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-bold">{t('provider.invoices')}</h1>
            <p className="text-sm text-muted-foreground mt-1">{t('invoices.subtitle')}</p>
          </div>
          <Button
            size="sm"
            className="gap-1.5 shrink-0"
            onClick={() => setShowCreate(v => !v)}
          >
            {showCreate ? t('common.cancel') : <><Plus className="h-4 w-4" />{t('invoices.create')}</>}
          </Button>
        </div>

        {showCreate && (
          <CreateInvoiceForm
            onCreated={() => {
              setShowCreate(false);
              load();
            }}
          />
        )}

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
                      <div className="h-3 bg-muted rounded w-1/4" />
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        ) : invoices.length > 0 ? (
          <div className="space-y-2">
            {invoices.map(inv => (
              <InvoiceListCard
                key={inv.id}
                invoice={inv}
                onGenerate={handleGenerate}
                generating={generating === inv.id}
              />
            ))}
          </div>
        ) : !showCreate ? (
          <EmptyState
            icon={FileSpreadsheet}
            title={t('invoices.empty')}
            description={t('invoices.emptyDesc')}
          />
        ) : null}
      </div>
    </ProviderLayout>
  );
}

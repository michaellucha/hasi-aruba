import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, Link, useLocation } from 'wouter';
import { ProviderLayout } from '@/components/provider-layout';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useAuth } from '@/contexts/auth-context';
import { useI18n } from '@/contexts/i18n-context';
import { useToast } from '@/hooks/use-toast';
import {
  AlertCircle, ArrowLeft, Calendar, CheckCircle2, Clock,
  DollarSign, Edit2, Eye, FileText, Loader2, Lock, MapPin, MessageSquare, Plus, Trash2, X, ImageIcon,
} from 'lucide-react';
import { HasiAssistPanel } from '@/components/hasi-assist/HasiAssistPanel';
import { useMarketplaceConversation } from '@/lib/chat-hooks';
import { FeeBreakdown, fetchFeePreview } from '@/components/fee-breakdown';
import type { FeePreviewData } from '@/components/fee-breakdown';
import { AnswerChooser, QuickQuote, draftToQuote, type QuickQuoteDraft } from '@/components/provider/quick-answer';

// ─── Live fee breakdown strip (debounced, used inside QuoteForm) ───────────────

function LiveFeeBreakdown({ grandTotal }: { grandTotal: number }) {
  const { token } = useAuth();
  const [preview, setPreview] = useState<FeePreviewData | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (grandTotal <= 0) { setPreview(null); return; }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setLoading(true);
      fetchFeePreview(grandTotal, 'normal', controller.signal, token)
        .then(d => { if (d) setPreview(d); else setPreview(null); })
        .catch(() => {})
        .finally(() => setLoading(false));
    }, 400);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [grandTotal, token]);

  if (grandTotal <= 0) return null;
  return (
    <FeeBreakdown
      laborAmount={preview?.laborAmount ?? null}
      hasiFee={preview?.hasiFee ?? null}
      providerReceives={preview?.providerReceives ?? null}
      locked={false}
      loading={loading && !preview}
      foundingDiscount={preview?.foundingDiscount}
      isFoundingProvider={preview?.isFoundingProvider}
      variant="marketplace"
      tierLabel={preview?.tierLabel}
      foundingJobsRemaining={preview?.foundingJobsRemaining}
    />
  );
}

// ─── Types ────────────────────────────────────────────────────────────────────

type LineItemType = 'labour' | 'materials' | 'additional' | 'discount';
interface LineItem { type: LineItemType; description: string; qty: string; unitPrice: string }

interface InviteMedia { id: string; url: string; mediaType: string }

interface ExistingQuote {
  id: string;
  status: string;
  quoteTitle: string | null;
  lineItemsJson: string | null;
  totalClientPrice: number | null;
  whatsIncluded: string | null;
  whatsExcluded: string | null;
  estimatedDuration: string | null;
  earliestAvailability: string | null;
  paymentTerms: string | null;
  depositRequired: number | null;
  warrantyInfo: string | null;
  quoteExpiresAt: string | null;
  providerNotes: string | null;
}

interface InviteDetail {
  id: string;
  inviteToken: string;
  status: string;
  expiresAt: string | null;
  sentAt: string | null;
  requestId: string;
  categoryName: string | null;
  areaName: string | null;
  photos: InviteMedia[];
  existingQuote: ExistingQuote | null;
  canSubmitFinalQuote: boolean;
  quoteEditable: boolean;
  request: {
    requestNumber: string;
    title: string;
    description: string;
    categoryId: string;
    areaId: string;
    preferredDate?: string | null;
    isFlexibleDate?: boolean;
    isUrgent?: boolean;
    hasAccess?: boolean;
    inspectionAccepted?: boolean;
    budgetAwg?: number | null;
    status?: string | null;
    // On-call fields
    timingType?: string | null;
    preferredHourlyRateAwg?: number | null;
    maxAuthorizedAmountAwg?: number | null;
  } | null;
}

type ResponseType = 'quote' | 'inspection' | 'clarification' | 'decline' | 'interested' | 'on_call';

// ─── Authenticated media component (handles photos + videos) ──────────────────

function AuthMedia({ url, mediaType, token }: { url: string; mediaType: string; token: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [enlarged, setEnlarged] = useState(false);
  const isVideo = mediaType === 'video';

  useEffect(() => {
    if (url.startsWith('http')) { setSrc(url); return; }
    // Strip leading /objects/ prefix so the storage proxy doesn't double-nest it
    const proxyPath = url.replace(/^\/objects\//, '');
    fetch(`/api/storage/objects/${proxyPath}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(r => r.blob())
      .then(b => setSrc(URL.createObjectURL(b)))
      .catch(() => {});
  }, [url, token]);

  if (!src) {
    return (
      <div className="aspect-square rounded-lg bg-muted flex items-center justify-center">
        <ImageIcon className="h-6 w-6 text-muted-foreground" />
      </div>
    );
  }

  return (
    <>
      <button
        onClick={() => setEnlarged(true)}
        className="aspect-square rounded-lg overflow-hidden hover:opacity-90 transition-opacity cursor-zoom-in relative"
      >
        {isVideo ? (
          <>
            <video src={src} className="w-full h-full object-cover" muted preload="metadata" />
            <div className="absolute inset-0 flex items-center justify-center bg-black/20">
              <div className="bg-black/60 rounded-full p-2">
                <svg className="h-5 w-5 text-white" fill="currentColor" viewBox="0 0 24 24">
                  <path d="M8 5v14l11-7z" />
                </svg>
              </div>
            </div>
          </>
        ) : (
          <img src={src} alt="" className="w-full h-full object-cover" />
        )}
      </button>
      {enlarged && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
          onClick={() => setEnlarged(false)}
        >
          <button
            className="absolute top-4 right-4 text-white bg-black/40 rounded-full p-1"
            onClick={() => setEnlarged(false)}
          >
            <X className="h-6 w-6" />
          </button>
          {isVideo ? (
            <video
              src={src}
              controls
              autoPlay
              className="max-h-[90vh] max-w-full rounded-lg"
              onClick={e => e.stopPropagation()}
            />
          ) : (
            <img
              src={src}
              alt=""
              className="max-h-[90vh] max-w-full object-contain rounded-lg"
              onClick={e => e.stopPropagation()}
            />
          )}
        </div>
      )}
    </>
  );
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function parseLineItemsFromJson(json: string | null | undefined): LineItem[] {
  if (!json) return [{ type: 'labour', description: '', qty: '1', unitPrice: '' }];
  try {
    const items = JSON.parse(json);
    if (!Array.isArray(items) || items.length === 0) return [{ type: 'labour', description: '', qty: '1', unitPrice: '' }];
    return items.map(i => ({
      type: (i.type as LineItemType) ?? 'labour',
      description: String(i.description ?? ''),
      qty: String(i.qty ?? '1'),
      unitPrice: String(i.unitPrice ?? ''),
    }));
  } catch {
    return [{ type: 'labour', description: '', qty: '1', unitPrice: '' }];
  }
}

// ─── Quote read-only view ─────────────────────────────────────────────────────

function QuoteReadOnly({ quote, locked }: { quote: ExistingQuote; locked?: boolean }) {
  const { t } = useI18n();
  const { token } = useAuth();
  const lineItems = React.useMemo(() => {
    try {
      const items = JSON.parse(quote.lineItemsJson ?? '[]');
      return Array.isArray(items) ? items as { type: string; description: string; qty: number; unitPrice: number; amountAwg: number }[] : [];
    } catch { return []; }
  }, [quote.lineItemsJson]);
  const grandTotal = lineItems.reduce((s, li) => s + (li.amountAwg ?? 0), 0);

  const [feePreview, setFeePreview] = useState<FeePreviewData | null>(null);
  const [feeLoading, setFeeLoading] = useState(false);

  useEffect(() => {
    const total = quote.totalClientPrice ?? grandTotal;
    if (total <= 0) return;
    const controller = new AbortController();
    setFeeLoading(true);
    fetchFeePreview(total, 'normal', controller.signal, token)
      .then(d => { if (d) setFeePreview(d); })
      .finally(() => setFeeLoading(false));
    return () => controller.abort();
  }, [quote.totalClientPrice, grandTotal, token]);

  return (
    <Card className={locked ? 'border-muted' : 'border-secondary/30'}>
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2">
          <FileText className="h-4 w-4" />
          {quote.quoteTitle ?? t('invite.finalQuoteSection')}
        </CardTitle>
        {locked && (
          <p className="text-xs text-muted-foreground flex items-center gap-1.5">
            <Lock className="h-3 w-3" />{t('jobs.detail.finalQuoteLocked')}
          </p>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        {lineItems.length > 0 && (
          <div className="space-y-1.5">
            {lineItems.map((li, i) => (
              <div key={i} className="flex items-center justify-between text-sm">
                <span className="text-muted-foreground">{li.description}</span>
                <span className={li.amountAwg < 0 ? 'text-red-600' : ''}>
                  AWG {(li.amountAwg ?? 0).toFixed(2)}
                </span>
              </div>
            ))}
            <div className="flex items-center justify-between text-sm font-semibold pt-2 border-t">
              <span>Total</span>
              <span>AWG {grandTotal.toFixed(2)}</span>
            </div>
            <FeeBreakdown
              laborAmount={feePreview?.laborAmount ?? null}
              hasiFee={feePreview?.hasiFee ?? null}
              providerReceives={feePreview?.providerReceives ?? null}
              locked
              loading={feeLoading}
              foundingDiscount={feePreview?.foundingDiscount}
              isFoundingProvider={feePreview?.isFoundingProvider}
              variant="marketplace"
              tierLabel={feePreview?.tierLabel}
              foundingJobsRemaining={feePreview?.foundingJobsRemaining}
            />
          </div>
        )}
        <div className="grid grid-cols-2 gap-3 text-sm text-muted-foreground">
          {quote.earliestAvailability && (
            <div><span className="font-medium text-foreground">Availability:</span><br />{quote.earliestAvailability}</div>
          )}
          {quote.estimatedDuration && (
            <div><span className="font-medium text-foreground">Duration:</span><br />{quote.estimatedDuration}</div>
          )}
          {quote.paymentTerms && (
            <div><span className="font-medium text-foreground">Payment:</span><br />{quote.paymentTerms}</div>
          )}
          {quote.depositRequired != null && (
            <div><span className="font-medium text-foreground">Deposit:</span><br />AWG {quote.depositRequired.toFixed(2)}</div>
          )}
          {quote.whatsIncluded && (
            <div className="col-span-2"><span className="font-medium text-foreground">Included:</span><br />{quote.whatsIncluded}</div>
          )}
          {quote.whatsExcluded && (
            <div className="col-span-2"><span className="font-medium text-foreground">Excluded:</span><br />{quote.whatsExcluded}</div>
          )}
          {quote.warrantyInfo && (
            <div className="col-span-2"><span className="font-medium text-foreground">Warranty:</span><br />{quote.warrantyInfo}</div>
          )}
          {quote.providerNotes && (
            <div className="col-span-2"><span className="font-medium text-foreground">Notes:</span><br />{quote.providerNotes}</div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

// ─── Quote form ───────────────────────────────────────────────────────────────

const LINE_TYPES: LineItemType[] = ['labour', 'materials', 'additional', 'discount'];

function QuoteForm({
  inspectionAccepted,
  onSubmit,
  loading,
  initialValues,
  submitLabel,
  relatedRecordId,
}: {
  inspectionAccepted: boolean | undefined;
  onSubmit: (data: Record<string, unknown>) => void;
  loading: boolean;
  initialValues?: ExistingQuote | null;
  submitLabel?: string;
  relatedRecordId?: string | null;
}) {
  const { t } = useI18n();
  const [quoteTitle, setQuoteTitle] = useState(initialValues?.quoteTitle ?? '');
  const [lineItems, setLineItems] = useState<LineItem[]>(
    parseLineItemsFromJson(initialValues?.lineItemsJson),
  );
  const [whatsIncluded, setWhatsIncluded] = useState(initialValues?.whatsIncluded ?? '');
  const [whatsExcluded, setWhatsExcluded] = useState(initialValues?.whatsExcluded ?? '');
  const [duration, setDuration] = useState(initialValues?.estimatedDuration ?? '');
  const [availability, setAvailability] = useState(initialValues?.earliestAvailability ?? '');
  const [paymentTerms, setPaymentTerms] = useState(initialValues?.paymentTerms ?? '');
  const [deposit, setDeposit] = useState(initialValues?.depositRequired != null ? String(initialValues.depositRequired) : '');
  const [warranty, setWarranty] = useState(initialValues?.warrantyInfo ?? '');
  const [expiresAt, setExpiresAt] = useState(initialValues?.quoteExpiresAt ?? '');
  const [notes, setNotes] = useState(initialValues?.providerNotes ?? '');

  const lineTotal = (li: LineItem) => {
    const qty = Number(li.qty) || 0;
    const unit = Number(li.unitPrice) || 0;
    const raw = qty * unit;
    return li.type === 'discount' ? -Math.abs(raw) : raw;
  };
  const grandTotal = lineItems.reduce((s, li) => s + lineTotal(li), 0);

  const setLineItemField = (idx: number, field: keyof LineItem, value: string) => {
    setLineItems(items => items.map((li, i) => i === idx ? { ...li, [field]: value } : li));
  };
  const addLine = (type: LineItemType = 'labour') =>
    setLineItems(items => [...items, { type, description: '', qty: '1', unitPrice: '' }]);
  const removeLine = (idx: number) => setLineItems(items => items.filter((_, i) => i !== idx));

  const handleSubmit = () => {
    if (!quoteTitle.trim() || !availability.trim()) return;
    const validItems = lineItems.filter(li => li.description.trim() && li.unitPrice !== '');
    onSubmit({
      responseType: 'quote',
      quoteTitle: quoteTitle.trim(),
      lineItemsJson: validItems.map(li => ({
        type: li.type,
        description: li.description.trim(),
        qty: Number(li.qty) || 1,
        unitPrice: Math.abs(Number(li.unitPrice)),
        amountAwg: lineTotal(li),
      })),
      totalClientPrice: grandTotal > 0 ? grandTotal : null,
      whatsIncluded: whatsIncluded.trim() || null,
      whatsExcluded: whatsExcluded.trim() || null,
      estimatedDuration: duration.trim() || null,
      earliestAvailability: availability.trim(),
      paymentTerms: paymentTerms.trim() || null,
      depositRequired: deposit ? Math.abs(Number(deposit)) : null,
      warrantyInfo: warranty.trim() || null,
      quoteExpiresAt: expiresAt || null,
      providerNotes: notes.trim() || null,
    });
  };

  const TYPE_COLORS: Record<LineItemType, string> = {
    labour: 'bg-blue-50 text-blue-700 border-blue-200',
    materials: 'bg-green-50 text-green-700 border-green-200',
    additional: 'bg-amber-50 text-amber-700 border-amber-200',
    discount: 'bg-red-50 text-red-700 border-red-200',
  };

  return (
    <div className="space-y-5">
      {inspectionAccepted === false && (
        <div className="flex items-start gap-2 p-3 rounded-lg bg-amber-50 border border-amber-200 text-sm text-amber-800">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{t('invite.inspectionNo')}</span>
        </div>
      )}

      {/* Quote title */}
      <div>
        <Label htmlFor="quoteTitle">{t('invite.field.quoteTitle')} *</Label>
        <Input
          id="quoteTitle"
          className="mt-1"
          placeholder={t('invite.field.quoteTitle.placeholder')}
          value={quoteTitle}
          onChange={e => setQuoteTitle(e.target.value)}
        />
      </div>

      {/* Line items */}
      <div>
        <Label>{t('invite.field.lineItems')}</Label>
        <div className="mt-2 space-y-2">
          {lineItems.map((li, idx) => (
            <div key={idx} className="grid grid-cols-3 sm:grid-cols-[100px_1fr_56px_80px_auto] gap-1.5 items-center">
              {/* Type selector — full width on mobile */}
              <select
                value={li.type}
                onChange={e => setLineItemField(idx, 'type', e.target.value)}
                className={`col-span-3 sm:col-span-1 h-9 rounded-md border text-xs font-medium px-2 cursor-pointer ${TYPE_COLORS[li.type]}`}
              >
                {LINE_TYPES.map(type => (
                  <option key={type} value={type}>{t(`invite.field.lineItem.type.${type}`)}</option>
                ))}
              </select>
              {/* Description — full width on mobile */}
              <Input
                placeholder={t('invite.field.lineItem.description')}
                value={li.description}
                onChange={e => setLineItemField(idx, 'description', e.target.value)}
                className="col-span-3 sm:col-span-1"
              />
              {/* Qty */}
              <Input
                type="number"
                min="1"
                placeholder={t('invite.field.lineItem.qty')}
                value={li.qty}
                onChange={e => setLineItemField(idx, 'qty', e.target.value)}
                className="text-center"
              />
              {/* Unit price */}
              <Input
                type="number"
                min="0"
                step="0.01"
                placeholder={t('invite.field.lineItem.unitPrice')}
                value={li.unitPrice}
                onChange={e => setLineItemField(idx, 'unitPrice', e.target.value)}
              />
              {/* Delete */}
              <Button
                variant="ghost"
                size="icon"
                className="h-9 w-9 shrink-0"
                onClick={() => removeLine(idx)}
                disabled={lineItems.length === 1}
              >
                <Trash2 className="h-4 w-4 text-muted-foreground" />
              </Button>
            </div>
          ))}
        </div>

        {/* Add line buttons */}
        <div className="flex flex-wrap gap-1.5 mt-2">
          {LINE_TYPES.map(type => (
            <Button key={type} variant="outline" size="sm" className="gap-1 text-xs h-8" onClick={() => addLine(type)}>
              <Plus className="h-3 w-3" /> {t(`invite.field.lineItem.type.${type}`)}
            </Button>
          ))}
        </div>

        {/* Running total */}
        {grandTotal !== 0 && (
          <div className={`mt-3 p-3 rounded-lg flex justify-between items-center text-sm font-semibold ${
            grandTotal <= 0 ? 'bg-red-50 border border-red-200' : 'bg-muted/50'
          }`}>
            <span className={grandTotal <= 0 ? 'text-red-700' : ''}>{t('invite.field.total')}</span>
            <span className={grandTotal <= 0 ? 'text-red-700' : ''}>AWG {grandTotal.toFixed(2)}</span>
          </div>
        )}
        {grandTotal <= 0 && lineItems.some(li => li.unitPrice !== '') && (
          <p className="mt-1 text-xs text-destructive">{t('invite.field.totalNegativeWarning')}</p>
        )}
        {/* Live fee breakdown — updates as the provider types */}
        <LiveFeeBreakdown grandTotal={grandTotal} />
      </div>

      {/* Scope */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <Label htmlFor="whatsIncluded">{t('invite.field.whatsIncluded')}</Label>
          <Textarea
            id="whatsIncluded"
            className="mt-1"
            rows={3}
            placeholder={t('invite.field.whatsIncluded.placeholder')}
            value={whatsIncluded}
            onChange={e => setWhatsIncluded(e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor="whatsExcluded">{t('invite.field.whatsExcluded')}</Label>
          <Textarea
            id="whatsExcluded"
            className="mt-1"
            rows={3}
            placeholder={t('invite.field.whatsExcluded.placeholder')}
            value={whatsExcluded}
            onChange={e => setWhatsExcluded(e.target.value)}
          />
        </div>
      </div>

      {/* Scheduling */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <Label htmlFor="duration">{t('invite.field.estimatedDuration')}</Label>
          <Input
            id="duration"
            className="mt-1"
            placeholder={t('invite.field.estimatedDuration.placeholder')}
            value={duration}
            onChange={e => setDuration(e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor="availability">{t('invite.field.availability')} *</Label>
          <Input
            id="availability"
            className="mt-1"
            placeholder={t('invite.field.availability.placeholder')}
            value={availability}
            onChange={e => setAvailability(e.target.value)}
          />
        </div>
      </div>

      {/* Payment */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <Label htmlFor="paymentTerms">{t('invite.field.paymentTerms')}</Label>
          <Input
            id="paymentTerms"
            className="mt-1"
            placeholder={t('invite.field.paymentTerms.placeholder')}
            value={paymentTerms}
            onChange={e => setPaymentTerms(e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor="deposit">{t('invite.field.depositRequired')}</Label>
          <Input
            id="deposit"
            className="mt-1"
            type="number"
            min="0"
            step="0.01"
            placeholder="0"
            value={deposit}
            onChange={e => setDeposit(e.target.value)}
          />
        </div>
      </div>

      {/* Warranty & expiry */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <Label htmlFor="warranty">{t('invite.field.warrantyInfo')}</Label>
          <Input
            id="warranty"
            className="mt-1"
            placeholder={t('invite.field.warrantyInfo.placeholder')}
            value={warranty}
            onChange={e => setWarranty(e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor="expiresAt">{t('invite.field.quoteExpiresAt')}</Label>
          <Input
            id="expiresAt"
            className="mt-1"
            type="date"
            value={expiresAt}
            onChange={e => setExpiresAt(e.target.value)}
          />
        </div>
      </div>

      {/* Notes */}
      <div>
        <Label htmlFor="notes">{t('invite.field.notes')}</Label>
        <Textarea
          id="notes"
          className="mt-1"
          rows={3}
          placeholder={t('invite.field.notes.placeholder')}
          value={notes}
          onChange={e => setNotes(e.target.value)}
        />
        <div className="mt-2">
          <HasiAssistPanel
            endpoint="provider-response"
            featureFlag="assistProviderEnabled"
            buttonLabel="Improve quotation explanation / Mejorar la explicación de cotización"
            notesPlaceholder="Describe the work, scope, and any key points you want to highlight… / Describe el trabajo, alcance, y puntos clave…"
            onApprove={text => setNotes(text)}
            relatedRecordId={relatedRecordId}
            extractText={draft => (draft as { body: string }).body ?? ''}
            showTranslate
          />
        </div>
      </div>

      <Button
        className="w-full"
        onClick={handleSubmit}
        disabled={loading || !quoteTitle.trim() || !availability.trim() || (lineItems.some(li => li.unitPrice !== '') && grandTotal <= 0)}
      >
        {loading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
        {submitLabel ?? t('invite.submit.quote')}
      </Button>
    </div>
  );
}

// ─── Inspection form ──────────────────────────────────────────────────────────

function InspectionForm({ onSubmit, loading, relatedRecordId }: { onSubmit: (data: Record<string, unknown>) => void; loading: boolean; relatedRecordId?: string | null }) {
  const { t } = useI18n();
  const [explanation, setExplanation] = useState('');
  const [inspectionType, setInspectionType] = useState<'free' | 'paid' | 'deducted'>('free');
  const [fee, setFee] = useState('');
  const [availability, setAvailability] = useState('');

  const handleSubmit = () => {
    if (!explanation.trim()) return;
    onSubmit({
      responseType: 'inspection',
      clarificationMessage: explanation.trim(),
      inspectionType,
      inspectionFee: inspectionType !== 'free' && fee ? Number(fee) : null,
      earliestAvailability: availability.trim() || null,
    });
  };

  return (
    <div className="space-y-5">
      <div>
        <Label htmlFor="explanation">{t('invite.field.inspectionExplanation')} *</Label>
        <Textarea
          id="explanation"
          className="mt-1"
          rows={4}
          placeholder={t('invite.field.inspectionExplanation.placeholder')}
          value={explanation}
          onChange={e => setExplanation(e.target.value)}
        />
        <div className="mt-2">
          <HasiAssistPanel
            endpoint="inspection-response"
            featureFlag="assistProviderEnabled"
            buttonLabel="Write an inspection response / Redactar respuesta de inspección"
            notesPlaceholder="Describe your inspection findings and observations… / Describe tus hallazgos e inspección…"
            onApprove={text => setExplanation(text)}
            relatedRecordId={relatedRecordId}
            extractText={draft => {
              const d = draft as { summary: string; findings: string[]; recommendations: string[] };
              const parts: string[] = [d.summary ?? ''];
              if (d.findings?.length) parts.push('Findings:\n' + d.findings.map((f: string) => '• ' + f).join('\n'));
              if (d.recommendations?.length) parts.push('Recommendations:\n' + d.recommendations.map((r: string) => '• ' + r).join('\n'));
              return parts.filter(Boolean).join('\n\n');
            }}
            showTranslate
          />
        </div>
      </div>

      <div>
        <Label>{t('invite.field.inspectionFeeModel')}</Label>
        <div className="mt-2 flex flex-col sm:flex-row gap-2">
          {(['free', 'paid', 'deducted'] as const).map(type => (
            <label key={type} className={`flex-1 flex items-center gap-2 p-3 rounded-lg border cursor-pointer text-sm font-medium transition-all ${
              inspectionType === type ? 'border-primary bg-primary/5 text-primary' : 'hover:border-muted-foreground/40'
            }`}>
              <input type="radio" className="accent-primary" checked={inspectionType === type} onChange={() => setInspectionType(type)} />
              {t(`invite.field.inspectionFeeModel.${type}`)}
            </label>
          ))}
        </div>
      </div>

      {inspectionType !== 'free' && (
        <div>
          <Label htmlFor="fee">{t('invite.field.inspectionFee')}</Label>
          <Input
            id="fee"
            className="mt-1"
            type="number"
            min="0"
            placeholder="0"
            value={fee}
            onChange={e => setFee(e.target.value)}
          />
        </div>
      )}

      <div>
        <Label htmlFor="inspAvail">{t('invite.field.inspectionAvailability')}</Label>
        <Input
          id="inspAvail"
          className="mt-1"
          placeholder={t('invite.field.availability.placeholder')}
          value={availability}
          onChange={e => setAvailability(e.target.value)}
        />
      </div>

      <Button
        className="w-full"
        onClick={handleSubmit}
        disabled={loading || !explanation.trim()}
      >
        {loading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
        {t('invite.submit.inspection')}
      </Button>
    </div>
  );
}

// ─── Clarification form ───────────────────────────────────────────────────────

function ClarificationForm({ onSubmit, loading, relatedRecordId }: { onSubmit: (data: Record<string, unknown>) => void; loading: boolean; relatedRecordId?: string | null }) {
  const { t } = useI18n();
  const [question, setQuestion] = useState('');

  const handleSubmit = () => {
    if (!question.trim()) return;
    onSubmit({ responseType: 'clarification', clarificationMessage: question.trim() });
  };

  return (
    <div className="space-y-5">
      <div className="flex items-start gap-2 p-3 rounded-lg bg-blue-50 border border-blue-200 text-sm text-blue-800">
        <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
        <span>{t('invite.field.clarificationNote')}</span>
      </div>
      <div>
        <Label htmlFor="question">{t('invite.field.clarificationQuestion')} *</Label>
        <Textarea
          id="question"
          className="mt-1"
          rows={4}
          placeholder={t('invite.field.clarificationQuestion.placeholder')}
          value={question}
          onChange={e => setQuestion(e.target.value)}
        />
        <div className="mt-2">
          <HasiAssistPanel
            endpoint="provider-response"
            featureFlag="assistProviderEnabled"
            buttonLabel="Improve my question / Mejorar mi pregunta"
            notesPlaceholder="What do you need clarified? / ¿Qué necesitas aclarar?"
            onApprove={text => setQuestion(text)}
            relatedRecordId={relatedRecordId}
            extractText={draft => (draft as { body: string }).body ?? ''}
            showTranslate
          />
        </div>
      </div>
      <Button
        className="w-full"
        onClick={handleSubmit}
        disabled={loading || !question.trim()}
      >
        {loading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
        {t('invite.submit.clarification')}
      </Button>
    </div>
  );
}

// ─── Decline form ─────────────────────────────────────────────────────────────

const DECLINE_REASONS = [
  'distance', 'expertise', 'booked', 'price', 'other',
] as const;

function DeclineForm({ onSubmit, loading }: { onSubmit: (data: Record<string, unknown>) => void; loading: boolean }) {
  const { t } = useI18n();
  const [reason, setReason] = useState<string>('');
  const [note, setNote] = useState('');

  const handleSubmit = () => {
    if (!reason) return;
    onSubmit({
      responseType: 'decline',
      declineReason: reason,
      providerNotes: note.trim() || null,
    });
  };

  return (
    <div className="space-y-5">
      <div>
        <Label>{t('invite.field.declineReason')} *</Label>
        <div className="mt-2 space-y-2">
          {DECLINE_REASONS.map(r => (
            <label key={r} className={`flex items-center gap-3 p-3 rounded-lg border cursor-pointer text-sm transition-all ${
              reason === r ? 'border-primary bg-primary/5' : 'hover:border-muted-foreground/40'
            }`}>
              <input
                type="radio"
                className="accent-primary"
                checked={reason === r}
                onChange={() => setReason(r)}
              />
              {t(`invite.field.declineReason.${r}`)}
            </label>
          ))}
        </div>
      </div>
      <div>
        <Label htmlFor="declineNote">{t('invite.field.declineNote')}</Label>
        <Textarea
          id="declineNote"
          className="mt-1"
          rows={3}
          value={note}
          onChange={e => setNote(e.target.value)}
        />
      </div>
      <Button
        variant="destructive"
        className="w-full"
        onClick={handleSubmit}
        disabled={loading || !reason}
      >
        {loading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
        {t('invite.submit.decline')}
      </Button>
    </div>
  );
}

function InterestedForm({ onSubmit, loading }: { onSubmit: (data: Record<string, unknown>) => void; loading: boolean }) {
  const [minimum, setMinimum] = useState('');
  const [maximum, setMaximum] = useState('');
  const [message, setMessage] = useState('');
  const [inspectionNeeded, setInspectionNeeded] = useState(false);
  const validRange = minimum !== '' && maximum !== '' && Number(minimum) >= 0 && Number(maximum) >= Number(minimum);
  return (
    <div className="space-y-4">
      <div>
        <p className="font-medium text-sm">Interested + estimate</p>
        <p className="text-sm text-muted-foreground mt-1">
          Share a non-binding price range. The customer can then ask you for an official quotation.
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="estimate-min">Minimum (AWG) *</Label>
          <Input id="estimate-min" type="number" min="0" step="0.01" className="mt-1" value={minimum} onChange={e => setMinimum(e.target.value)} />
        </div>
        <div>
          <Label htmlFor="estimate-max">Maximum (AWG) *</Label>
          <Input id="estimate-max" type="number" min="0" step="0.01" className="mt-1" value={maximum} onChange={e => setMaximum(e.target.value)} />
        </div>
      </div>
      {!validRange && (minimum !== '' || maximum !== '') && (
        <p className="text-xs text-destructive">Enter a maximum that is at least the minimum.</p>
      )}
      <div>
        <Label htmlFor="estimate-message">Short message *</Label>
        <Textarea id="estimate-message" className="mt-1" rows={3} maxLength={500} value={message} onChange={e => setMessage(e.target.value)} placeholder="What does this estimate cover?" />
        <p className="mt-1 text-right text-xs text-muted-foreground">{message.length}/500</p>
      </div>
      <label className="flex items-start gap-2.5 rounded-lg border p-3 cursor-pointer">
        <input type="checkbox" checked={inspectionNeeded} onChange={e => setInspectionNeeded(e.target.checked)} className="mt-0.5 h-4 w-4" />
        <span className="text-sm">
          <span className="font-medium block">Inspection needed first</span>
          <span className="text-muted-foreground">The final official quote depends on an inspection.</span>
        </span>
      </label>
      <Button
        className="w-full"
        onClick={() => onSubmit({
          responseType: 'interested',
          estimateMinAwg: Number(minimum),
          estimateMaxAwg: Number(maximum),
          estimateNote: message.trim(),
          estimateInspectionNeeded: inspectionNeeded,
        })}
        disabled={loading || !validRange || !message.trim()}
      >
        {loading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
        Share interest + estimate
      </Button>
    </div>
  );
}

// ─── On-call response form ────────────────────────────────────────────────────

const ON_CALL_RESPONSE_TYPES = [
  { key: 'available_now',     label: '✅ Available now' },
  { key: 'estimated_arrival', label: '🕐 Estimated arrival' },
  { key: 'call_out_fee',      label: '💰 Call-out fee' },
  { key: 'hourly_rate',       label: '⏱ Hourly rate' },
  { key: 'fixed_quote',       label: '📋 Fixed quote' },
  { key: 'inspection_required', label: '🔍 Inspection required' },
  { key: 'clarification',     label: '💬 Need clarification' },
  { key: 'declined',          label: '❌ Decline' },
] as const;

function OnCallResponseForm({ onSubmit, loading }: { onSubmit: (data: Record<string, unknown>) => void; loading: boolean }) {
  const [responseType, setResponseType] = useState<string>('available_now');
  const [arrivalEstimateMinutes, setArrivalEstimateMinutes] = useState('');
  const [calloutFeeAwg, setCalloutFeeAwg] = useState('');
  const [hourlyRateAwg, setHourlyRateAwg] = useState('');
  const [fixedQuoteAwg, setFixedQuoteAwg] = useState('');
  const [inspectionRequired, setInspectionRequired] = useState(false);
  const [note, setNote] = useState('');

  const handleSubmit = () => {
    onSubmit({
      responseType,
      arrivalEstimateMinutes: arrivalEstimateMinutes ? Number(arrivalEstimateMinutes) : undefined,
      calloutFeeAwg: calloutFeeAwg ? Math.round(Number(calloutFeeAwg) * 100) : undefined,
      hourlyRateAwg: hourlyRateAwg ? Math.round(Number(hourlyRateAwg) * 100) : undefined,
      fixedQuoteAwg: fixedQuoteAwg ? Math.round(Number(fixedQuoteAwg) * 100) : undefined,
      inspectionRequired,
      note: note.trim() || undefined,
    });
  };

  const isDecline = responseType === 'declined';

  return (
    <Card className={isDecline ? 'border-destructive/30' : 'border-primary/30'}>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">⚡ On-Call Response</CardTitle>
        <p className="text-xs text-muted-foreground">Let the customer know how you can help right now</p>
      </CardHeader>
      <CardContent className="space-y-5">
        {/* Response type selector */}
        <div className="flex flex-wrap gap-2">
          {ON_CALL_RESPONSE_TYPES.map(opt => (
            <button
              key={opt.key}
              type="button"
              onClick={() => setResponseType(opt.key)}
              className={`px-3 py-1.5 rounded-full text-sm font-medium border transition-all ${
                responseType === opt.key
                  ? opt.key === 'declined'
                    ? 'bg-destructive text-white border-destructive'
                    : 'bg-primary text-white border-primary'
                  : opt.key === 'declined'
                    ? 'text-destructive border-destructive/40 hover:bg-destructive/10'
                    : 'hover:border-primary/40 hover:text-primary'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {/* Conditional fields */}
        {responseType === 'estimated_arrival' && (
          <div className="space-y-1.5">
            <Label>Estimated arrival (minutes)</Label>
            <Input
              type="number"
              min="1"
              placeholder="e.g. 30"
              value={arrivalEstimateMinutes}
              onChange={(e) => setArrivalEstimateMinutes(e.target.value)}
            />
          </div>
        )}
        {(responseType === 'call_out_fee' || responseType === 'hourly_rate' || responseType === 'fixed_quote') && (
          <div className="space-y-3">
            {responseType === 'call_out_fee' && (
              <div className="space-y-1.5">
                <Label>Call-out fee (AWG)</Label>
                <Input
                  type="number"
                  min="0"
                  placeholder="e.g. 75"
                  value={calloutFeeAwg}
                  onChange={(e) => setCalloutFeeAwg(e.target.value)}
                />
              </div>
            )}
            {responseType === 'hourly_rate' && (
              <div className="space-y-1.5">
                <Label>Hourly rate (AWG)</Label>
                <Input
                  type="number"
                  min="0"
                  placeholder="e.g. 85"
                  value={hourlyRateAwg}
                  onChange={(e) => setHourlyRateAwg(e.target.value)}
                />
              </div>
            )}
            {responseType === 'fixed_quote' && (
              <div className="space-y-1.5">
                <Label>Fixed quote total (AWG)</Label>
                <Input
                  type="number"
                  min="0"
                  placeholder="e.g. 250"
                  value={fixedQuoteAwg}
                  onChange={(e) => setFixedQuoteAwg(e.target.value)}
                />
              </div>
            )}
          </div>
        )}

        {/* Note */}
        <div className="space-y-1.5">
          <Label>Note (optional)</Label>
          <Textarea
            placeholder="Any additional message for the customer…"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={2}
          />
        </div>

        <Button
          className="w-full"
          variant={isDecline ? 'destructive' : 'default'}
          onClick={handleSubmit}
          disabled={loading}
        >
          {loading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
          {isDecline ? 'Decline invite' : 'Submit response'}
        </Button>
      </CardContent>
    </Card>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────

/**
 * One instance per invite: everything typed or chosen (the price draft, the chosen answer,
 * "submitted") belongs to that job and must never follow the provider to another one.
 */
export default function ProviderInviteDetailPage() {
  const { token } = useParams<{ token: string }>();
  return <InviteDetail key={token} />;
}

function InviteDetail() {
  const { token } = useParams<{ token: string }>();
  const { token: authToken } = useAuth();
  const { t, lang } = useI18n();
  const { toast } = useToast();
  const [, navigate] = useLocation();
  // The simple price form is shown first; "More details" opens the full form with its values.
  const [fullQuote, setFullQuote] = useState<QuickQuoteDraft | null>(null);
  // What was typed in the simple form, kept while the provider looks at another answer or the full form.
  const quickDraft = useRef<QuickQuoteDraft | undefined>(undefined);

  // Parse ?mode and ?jobId from URL
  const urlParams = new URLSearchParams(typeof window !== 'undefined' ? window.location.search : '');
  const mode = urlParams.get('mode') as 'edit' | 'view' | null;
  const jobId = urlParams.get('jobId');

  const authHeaders: Record<string, string> = authToken ? { Authorization: `Bearer ${authToken}` } : {};

  const [invite, setInvite] = useState<InviteDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [responseType, setResponseType] = useState<ResponseType>('quote');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  // Discover the conversation for this invite's request — used for "Message HASI" button
  const { data: conversationDiscovery, refetch: refetchConversation } = useMarketplaceConversation(invite?.requestId, authHeaders);

  const fetchInvite = useCallback(async () => {
    if (!token || !authToken) return;
    try {
      const r = await fetch(`/api/provider/invites/${token}`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      if (!r.ok) throw new Error(r.status === 404 ? 'Invite not found or does not belong to your account.' : 'Failed to load invite.');
      setInvite(await r.json());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unknown error');
    } finally {
      setLoading(false);
    }
  }, [token, authToken]);

  useEffect(() => { fetchInvite(); }, [fetchInvite]);

  const handleSubmit = async (data: Record<string, unknown>) => {
    if (!authToken || !token) return;
    setSubmitting(true);
    try {
      const r = await fetch(`/api/provider/invites/${token}/respond`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
        body: JSON.stringify(data),
      });
      if (!r.ok) {
        const body = await r.json().catch(() => ({}));
        throw new Error(body.error ?? 'Failed to submit response');
      }
      setSubmitted(true);
      toast({ title: t('invite.success') });
      fetchInvite();
      if (data.responseType === 'interested') void refetchConversation();
    } catch (e) {
      toast({ title: e instanceof Error ? e.message : 'Failed to submit', variant: 'destructive' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleOnCallSubmit = async (data: Record<string, unknown>) => {
    if (!authToken || !token) return;
    setSubmitting(true);
    try {
      const r = await fetch(`/api/provider/invites/${token}/on-call-respond`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
        body: JSON.stringify(data),
      });
      if (!r.ok) {
        const body = await r.json().catch(() => ({}));
        throw new Error(body.error ?? 'Failed to submit on-call response');
      }
      setSubmitted(true);
      toast({ title: t('invite.success') });
      fetchInvite();
    } catch (e) {
      toast({ title: e instanceof Error ? e.message : 'Failed to submit', variant: 'destructive' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleEditSubmit = async (data: Record<string, unknown>) => {
    if (!authToken || !token) return;
    setSubmitting(true);
    try {
      const r = await fetch(`/api/provider/invites/${token}/respond`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
        body: JSON.stringify(data),
      });
      if (!r.ok) {
        const body = await r.json().catch(() => ({}));
        throw new Error(body.error ?? 'Failed to update quote');
      }
      toast({ title: t('invite.editMode.updateSuccess') });
      await fetchInvite();
      if (jobId) navigate(`/provider/jobs/${jobId}`);
    } catch (e) {
      toast({ title: e instanceof Error ? e.message : 'Failed to update', variant: 'destructive' });
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <ProviderLayout>
        <div className="flex items-center justify-center py-24">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </div>
      </ProviderLayout>
    );
  }

  if (error || !invite) {
    return (
      <ProviderLayout>
        <div className="max-w-2xl mx-auto">
          <Link href="/provider/invites" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground mb-6">
            <ArrowLeft className="h-4 w-4" /> {t('invite.backToInvites')}
          </Link>
          <Card className="border-destructive/40">
            <CardContent className="p-6 flex items-start gap-3">
              <AlertCircle className="h-5 w-5 text-destructive shrink-0 mt-0.5" />
              <p className="text-sm text-destructive">{error ?? 'Invite not found'}</p>
            </CardContent>
          </Card>
        </div>
      </ProviderLayout>
    );
  }

  const req = invite.request;
  const expired = invite.expiresAt ? new Date(invite.expiresAt) < new Date() : false;
  const responded = invite.status === 'responded' || submitted;

  // Title sent with a simple price (the full form lets the provider write their own).
  const quoteTitle = req?.title?.trim() || [invite.categoryName, req?.requestNumber].filter(Boolean).join(' – ') || 'Quote';
  const backToSimple = (
    <button type="button" onClick={() => setFullQuote(null)} className="mb-4 inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-hasi-aqua-ink hover:underline">
      <ArrowLeft className="h-4 w-4" aria-hidden="true" /> {t('pw.q.simple')}
    </button>
  );

  return (
    <ProviderLayout>
      <div className="max-w-2xl mx-auto space-y-6 pb-12">
        {/* Back link — context-aware */}
        {jobId ? (
          <button
            onClick={() => navigate(`/provider/jobs/${jobId}`)}
            className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
          >
            <ArrowLeft className="h-4 w-4" /> {t('invite.editMode.back')}
          </button>
        ) : (
          <Link href="/provider/invites" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-4 w-4" /> {t('invite.backToInvites')}
          </Link>
        )}

        {/* Header */}
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <p className="font-mono text-sm text-muted-foreground mb-1">{req?.requestNumber}</p>
            <h1 className="font-display text-2xl font-bold">{req?.title ?? t('invite.title')}</h1>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {req?.isUrgent && (
              <Badge className="bg-red-100 text-red-700 border-red-200 hover:bg-red-100">
                <AlertCircle className="h-3 w-3 mr-1" /> {t('invite.urgentBadge')}
              </Badge>
            )}
            {expired && !responded ? (
              <Badge variant="secondary" className="bg-red-50 text-red-700 border-red-200">{t('invite.statusExpiredBadge')}</Badge>
            ) : responded ? (
              <Badge variant="secondary" className="bg-green-50 text-green-700 border-green-200">
                <CheckCircle2 className="h-3 w-3 mr-1" /> {t('invite.responded')}
              </Badge>
            ) : (
              <Badge variant="secondary" className="bg-primary/10 text-primary border-primary/20">{t('invite.pending')}</Badge>
            )}
            {conversationDiscovery?.conversationId && (
              <Button
                variant="outline"
                size="sm"
                className="gap-1.5"
                onClick={() => navigate(`/provider/messages/${conversationDiscovery.conversationId}?quoteInvite=${token}`)}
              >
                <MessageSquare className="h-3.5 w-3.5" />
                Message HASI
              </Button>
            )}
          </div>
        </div>

        {/* Job overview: what the customer wrote, then only the facts that are known */}
        <section aria-label={t('invite.jobDetails')} className="rounded-[22px_22px_22px_6px] bg-white p-4 shadow-[0_1px_0_var(--hasi-line),0_6px_18px_rgba(6,43,79,0.07)] sm:p-6">
          {req?.description && (
            <p className="whitespace-pre-line text-base leading-relaxed text-hasi-navy">{req.description}</p>
          )}
          <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-2 text-sm text-[#3E546A]">
            {(invite.categoryName || invite.areaName) && (
              <li className="flex items-center gap-1.5"><MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />{[invite.categoryName, invite.areaName].filter(Boolean).join(' · ')}</li>
            )}
            {req?.preferredDate && (
              <li className="flex items-center gap-1.5"><Calendar className="h-4 w-4 shrink-0" aria-hidden="true" />{req.preferredDate}{req.isFlexibleDate ? ` (${t('pw.ans.flexible')})` : ''}</li>
            )}
            {!!req?.budgetAwg && (
              <li className="flex items-center gap-1.5"><DollarSign className="h-4 w-4 shrink-0" aria-hidden="true" />{t('invite.budget')}: AWG {req.budgetAwg}</li>
            )}
            {invite.expiresAt && !expired && !responded && (
              <li className="flex items-center gap-1.5 font-semibold text-hasi-amber-ink"><Clock className="h-4 w-4 shrink-0" aria-hidden="true" />{t('invite.deadline')} {new Date(invite.expiresAt).toLocaleDateString(lang === 'es' ? 'es' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}</li>
            )}
          </ul>
          <p className="mt-3 border-t border-hasi-line pt-3 text-[13px] text-muted-foreground">{t('invite.noContact')}</p>
        </section>

        {/* On-call context card */}
        {req?.timingType === 'on_call' && (
          <Card className="border-primary/30 bg-primary/5">
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center gap-2">
                ⚡ {t('lang') === 'es' ? 'Solicitud On-Call' : 'On-Call Request'}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm text-muted-foreground">
              <p>
                {t('lang') === 'es'
                  ? 'El cliente necesita un proveedor de forma urgente. Tu disponibilidad inmediata es clave.'
                  : 'The customer needs a provider urgently. Your immediate availability is key.'}
              </p>
              {req.preferredHourlyRateAwg && (
                <p>
                  <span className="font-medium text-foreground">
                    {t('lang') === 'es' ? 'Tarifa/hora preferida:' : 'Preferred hourly rate:'}
                  </span>{' '}
                  AWG {req.preferredHourlyRateAwg}
                </p>
              )}
              {req.maxAuthorizedAmountAwg && (
                <p>
                  <span className="font-medium text-foreground">
                    {t('lang') === 'es' ? 'Monto máximo autorizado:' : 'Max authorized amount:'}
                  </span>{' '}
                  AWG {req.maxAuthorizedAmountAwg}
                </p>
              )}
              <p className="text-xs italic pt-1">
                {t('lang') === 'es'
                  ? 'Si te eligen, verás cómo entrar y hablarás con el cliente en el chat de Hasi.'
                  : 'If you are selected, you get the access details and talk to the customer in the Hasi chat.'}
              </p>
            </CardContent>
          </Card>
        )}

        {/* Photos */}
        {invite.photos.length > 0 ? (
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">{t('invite.media')}</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                {invite.photos.map(photo => (
                  <AuthMedia key={photo.id} url={photo.url} mediaType={photo.mediaType} token={authToken!} />
                ))}
              </div>
            </CardContent>
          </Card>
        ) : null}

        {/* Response section — context-aware routing */}
        {/* 1. View mode: read-only quote */}
        {mode === 'view' && invite.existingQuote ? (
          <QuoteReadOnly quote={invite.existingQuote} locked={!invite.quoteEditable} />
        ) : mode === 'view' && !invite.existingQuote ? (
          <Card className="border-muted">
            <CardContent className="p-6 flex items-start gap-3">
              <AlertCircle className="h-5 w-5 text-muted-foreground shrink-0 mt-0.5" />
              <p className="text-sm text-muted-foreground">No final quote found for this invite.</p>
            </CardContent>
          </Card>
        ) : mode === 'edit' && invite.existingQuote && invite.quoteEditable ? (
          /* 2. Edit mode: pre-filled QuoteForm → PUT */
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center gap-2">
                <Edit2 className="h-4 w-4" />{t('invite.editMode.title')}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <QuoteForm
                key={invite.existingQuote.id}
                initialValues={invite.existingQuote}
                inspectionAccepted={req?.inspectionAccepted}
                onSubmit={handleEditSubmit}
                loading={submitting}
                submitLabel={t('invite.submit.updateQuote')}
                relatedRecordId={jobId || undefined}
              />
            </CardContent>
          </Card>
        ) : mode === 'edit' && invite.existingQuote && !invite.quoteEditable ? (
          /* 3. Edit mode but locked */
          <>
            <Card className="border-amber-200 bg-amber-50/30">
              <CardContent className="p-6 flex items-start gap-3">
                <Lock className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" />
                <p className="text-sm text-amber-800">{t('invite.viewMode.readOnly')}</p>
              </CardContent>
            </Card>
            <QuoteReadOnly quote={invite.existingQuote} locked />
          </>
        ) : invite.canSubmitFinalQuote ? (
          /* 4. Submit initial final quote after inspection */
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center gap-2">
                <FileText className="h-4 w-4" />{t('invite.finalQuoteSection')}
              </CardTitle>
              <p className="text-xs text-muted-foreground">{t('invite.finalQuotePendingBanner')}</p>
            </CardHeader>
            <CardContent>
              {fullQuote ? (
                <>
                  {backToSimple}
                  <QuoteForm
                    inspectionAccepted={req?.inspectionAccepted}
                    onSubmit={handleSubmit}
                    loading={submitting}
                    initialValues={draftToQuote(fullQuote, quoteTitle, lang)}
                    submitLabel={t('invite.submit.submitFinalQuote')}
                    relatedRecordId={jobId || undefined}
                  />
                </>
              ) : (
                <QuickQuote title={quoteTitle} onSubmit={handleSubmit} loading={submitting} submitLabel={t('pw.q.sendFinal')} onMore={setFullQuote} initial={quickDraft.current} onDraft={d => { quickDraft.current = d; }} />
              )}
            </CardContent>
          </Card>
        ) : expired && !responded ? (
          /* 5. Expired */
          <Card className="border-red-200">
            <CardContent className="p-6 flex items-start gap-3">
              <AlertCircle className="h-5 w-5 text-destructive shrink-0 mt-0.5" />
              <p className="text-sm text-destructive">{t('invite.expired')}</p>
            </CardContent>
          </Card>
        ) : responded ? (
          /* 6. Responded: show quote if present, else generic confirmation */
          invite.existingQuote ? (
            <QuoteReadOnly quote={invite.existingQuote} locked={!invite.quoteEditable} />
          ) : (
            <Card className="border-green-200 bg-green-50/30">
              <CardContent className="p-6 flex items-start gap-3">
                <CheckCircle2 className="h-5 w-5 text-green-600 shrink-0 mt-0.5" />
                <div>
                  <p className="font-medium text-green-800 text-sm">{t('invite.responded')}</p>
                  <p className="text-sm text-green-700 mt-0.5">{t('invite.respondedDesc')}</p>
                </div>
              </CardContent>
            </Card>
          )
        ) : req?.timingType === 'on_call' ? (
          /* 7a. On-call pending invite — on-call response form */
          <OnCallResponseForm onSubmit={handleOnCallSubmit} loading={submitting} />
        ) : (
          /* 7. Normal pending invite: three clear choices, then the simple form for that choice */
          <section aria-labelledby="answer-h" className="rounded-[22px_22px_22px_6px] bg-white p-4 shadow-[0_1px_0_var(--hasi-line),0_6px_18px_rgba(6,43,79,0.07)] sm:p-6">
            <h2 id="answer-h" className="mb-3 font-display text-xl font-bold text-hasi-navy">{t('pw.ans.title')}</h2>
            <AnswerChooser value={responseType as 'quote' | 'inspection' | 'decline' | 'interested' | 'clarification'} onChange={k => { setResponseType(k); setFullQuote(null); }} />

            <div className="mt-5 border-t border-hasi-line pt-5">
              {responseType === 'quote' && (fullQuote ? (
                <>
                  {backToSimple}
                  <QuoteForm
                    inspectionAccepted={req?.inspectionAccepted}
                    onSubmit={handleSubmit}
                    loading={submitting}
                    initialValues={draftToQuote(fullQuote, quoteTitle, lang)}
                    relatedRecordId={jobId || undefined}
                  />
                </>
              ) : (
                <>
                  {req?.inspectionAccepted === false && (
                    <p className="mb-5 flex items-start gap-2 rounded-2xl bg-hasi-amber-wash px-4 py-3 text-sm text-hasi-amber-ink">
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{t('invite.inspectionNo')}
                    </p>
                  )}
                  <QuickQuote title={quoteTitle} onSubmit={handleSubmit} loading={submitting} onMore={setFullQuote} initial={quickDraft.current} onDraft={d => { quickDraft.current = d; }} />
                </>
              ))}
              {responseType === 'inspection' && (
                <>
                  {req?.inspectionAccepted === false && (
                    <p className="mb-5 flex items-start gap-2 rounded-2xl bg-hasi-amber-wash px-4 py-3 text-sm text-hasi-amber-ink">
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />{t('invite.inspectionNo')}
                    </p>
                  )}
                  <InspectionForm onSubmit={handleSubmit} loading={submitting} relatedRecordId={jobId || undefined} />
                </>
              )}
              {responseType === 'clarification' && (
                <ClarificationForm onSubmit={handleSubmit} loading={submitting} relatedRecordId={jobId || undefined} />
              )}
              {responseType === 'interested' && (
                <InterestedForm onSubmit={handleSubmit} loading={submitting} />
              )}
              {responseType === 'decline' && (
                <DeclineForm onSubmit={handleSubmit} loading={submitting} />
              )}
            </div>
          </section>
        )}
      </div>
    </ProviderLayout>
  );
}

/**
 * The simple way to answer a job (Coastline): three clear choices, and a price in three taps.
 * It sends the same payload as the full quote form (and as the WhatsApp bot), so pricing, fees,
 * validation and admin review are unchanged. Everything else lives behind "More details".
 */
import { useEffect, useId, useRef, useState } from 'react';
import { BadgeDollarSign, Eye, Loader2, Plus, ThumbsDown, X, type LucideIcon } from 'lucide-react';
import { useAuth } from '@/contexts/auth-context';
import { useI18n } from '@/contexts/i18n-context';
import { fetchFeePreview, type FeePreviewData } from '@/components/fee-breakdown';

export type AnswerKind = 'quote' | 'inspection' | 'decline' | 'interested' | 'clarification';

const MAIN: { key: AnswerKind; icon: LucideIcon; title: string; hint: string }[] = [
  { key: 'quote', icon: BadgeDollarSign, title: 'pw.ans.price', hint: 'pw.ans.priceHint' },
  { key: 'inspection', icon: Eye, title: 'pw.ans.visit', hint: 'pw.ans.visitHint' },
  { key: 'decline', icon: ThumbsDown, title: 'pw.ans.no', hint: 'pw.ans.noHint' },
];

/** Three big choices; the two rarely used answers sit underneath as plain links. */
export function AnswerChooser({ value, onChange }: { value: AnswerKind; onChange: (k: AnswerKind) => void }) {
  const { t } = useI18n();
  return (
    <div>
      <div role="group" aria-label={t('pw.ans.title')} className="grid gap-2 sm:grid-cols-3">
        {MAIN.map(({ key, icon: Icon, title, hint }) => {
          const on = value === key;
          return (
            <button
              key={key}
              type="button"
              aria-pressed={on}
              onClick={() => onChange(key)}
              className={[
                'flex min-h-16 items-center gap-3 rounded-[16px] border-2 px-4 py-3 text-left transition-[background-color,border-color,color] duration-150',
                'focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-hasi-turquoise',
                on
                  ? key === 'decline' ? 'border-red-700 bg-red-50 text-red-800' : 'border-hasi-navy bg-hasi-navy text-white'
                  : 'border-hasi-line bg-white text-hasi-navy hover:border-[#CFC6B5]',
              ].join(' ')}
            >
              <Icon className={`h-6 w-6 shrink-0 ${on && key !== 'decline' ? 'text-hasi-warm-yellow' : ''}`} aria-hidden="true" />
              <span className="min-w-0">
                <span className="block font-display text-base font-semibold leading-tight">{t(title)}</span>
                <span className={`block text-[13px] leading-snug ${on ? (key === 'decline' ? 'text-red-800/80' : 'text-white/75') : 'text-muted-foreground'}`}>{t(hint)}</span>
              </span>
            </button>
          );
        })}
      </div>
      <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
        <span>{t('pw.ans.other')}</span>
        {(['interested', 'clarification'] as const).map(k => (
          <button
            key={k}
            type="button"
            aria-pressed={value === k}
            onClick={() => onChange(k)}
            className={`min-h-11 font-semibold underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-hasi-turquoise ${value === k ? 'text-hasi-navy underline' : 'text-hasi-aqua-ink'}`}
          >
            {t(k === 'interested' ? 'pw.ans.estimate' : 'pw.ans.question')}
          </button>
        ))}
      </p>
    </div>
  );
}

/** "150", "150.5", "1.250,50", "AWG 99,50" → number, or null. */
export function parseAmount(text: string): number | null {
  let s = text.trim().replace(/^(awg|afl\.?|ƒ|fl\.?)\s*/i, '').replace(/\s/g, '');
  if (!s) return null;
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d+,\d{1,2}$/.test(s)) s = s.replace(',', '.');
  else s = s.replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) && n <= 1_000_000 ? n : null;
}

const awg = (n: number) => `AWG ${n.toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;

export interface QuickQuoteDraft { labour: string; materials: string; when: string; note: string }

function AmountField({ id, label, hint, value, onChange, autoFocus, error }: {
  id: string; label: string; hint?: string; value: string; onChange: (v: string) => void; autoFocus?: boolean; error?: string;
}) {
  return (
    <div>
      <label htmlFor={id} className="block font-display text-base font-semibold text-hasi-navy">{label}</label>
      {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
      <div className={`mt-2 flex h-14 items-center rounded-[14px] border-2 bg-white px-4 transition-[border-color] duration-150 focus-within:border-hasi-turquoise ${error ? 'border-red-600' : 'border-hasi-line'}`}>
        <span className="mr-2 font-display text-lg font-semibold text-muted-foreground" aria-hidden="true">AWG</span>
        <input
          id={id}
          inputMode="decimal"
          autoComplete="off"
          autoFocus={autoFocus}
          value={value}
          onChange={e => onChange(e.target.value)}
          placeholder="0"
          aria-invalid={!!error}
          aria-describedby={error ? `${id}-err` : undefined}
          className="h-full w-full min-w-0 bg-transparent font-display text-2xl font-bold tabular-nums text-hasi-navy outline-none placeholder:text-[#B9C4CE]"
        />
      </div>
      {error && <p id={`${id}-err`} role="alert" className="mt-1 text-sm text-red-700">{error}</p>}
    </div>
  );
}

/**
 * Price, optional materials, when, optional note. `onMore` opens the full form with these
 * values carried over.
 */
export function QuickQuote({ title, onSubmit, loading, submitLabel, onMore, initial, onDraft }: {
  title: string;
  onSubmit: (data: Record<string, unknown>) => void;
  loading: boolean;
  submitLabel?: string;
  onMore: (draft: QuickQuoteDraft) => void;
  initial?: Partial<QuickQuoteDraft>;
  /** Called with the current values whenever they change, so the page can restore them later. */
  onDraft?: (draft: QuickQuoteDraft) => void;
}) {
  const { t, lang } = useI18n();
  const { token } = useAuth();
  const uid = useId();
  // "Today" and "Tomorrow" are saved with their date (Aruba time), so the answer still reads right later.
  const dayWithDate = (label: string, offset: number) => {
    const d = new Date(Date.now() + offset * 86400e3);
    return `${label}, ${d.toLocaleDateString(lang === 'es' ? 'es' : 'en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'America/Aruba' })}`;
  };
  const days = [
    { label: t('pw.q.today'), value: dayWithDate(t('pw.q.today'), 0) },
    { label: t('pw.q.tomorrow'), value: dayWithDate(t('pw.q.tomorrow'), 1) },
    { label: t('pw.q.week'), value: t('pw.q.week') },
  ];
  const [labour, setLabour] = useState(initial?.labour ?? '');
  const [materials, setMaterials] = useState(initial?.materials ?? '');
  const [showMaterials, setShowMaterials] = useState(!!initial?.materials);
  const [when, setWhen] = useState(initial?.when ?? '');
  // A restored value that is not exactly one of the quick choices belongs to "Another day"
  // (free text such as "Tomorrow after 3pm", or "Tomorrow, …" restored on a later day).
  const [otherDay, setOtherDay] = useState(() => !!initial?.when && !days.some(d => d.value === initial.when));
  const [note, setNote] = useState(initial?.note ?? '');
  const [showNote, setShowNote] = useState(!!initial?.note);
  const [tried, setTried] = useState(false);
  const [fee, setFee] = useState<FeePreviewData | null>(null);

  const labourN = parseAmount(labour);
  const materialsN = showMaterials && materials.trim() ? parseAmount(materials) : 0;
  const total = (labourN ?? 0) + (materialsN ?? 0);
  const labourBad = labour.trim() !== '' && (labourN === null || labourN <= 0);
  const materialsBad = materialsN === null;
  const ready = labourN !== null && labourN > 0 && !materialsBad && when.trim().length >= 2;

  // The same fee preview the full form shows, fetched a moment after typing stops.
  useEffect(() => {
    if (total <= 0) { setFee(null); return; }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      fetchFeePreview(total, 'normal', controller.signal, token).then(d => setFee(d ?? null)).catch(() => {});
    }, 400);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [total, token]);

  const draft = (): QuickQuoteDraft => ({ labour, materials: showMaterials ? materials : '', when, note: showNote ? note : '' });
  const formRef = useRef<HTMLFormElement>(null);
  const onDraftRef = useRef(onDraft);
  onDraftRef.current = onDraft;
  useEffect(() => { onDraftRef.current?.({ labour, materials: showMaterials ? materials : '', when, note: showNote ? note : '' }); }, [labour, materials, showMaterials, when, note, showNote]);

  const send = () => {
    setTried(true);
    if (!ready || labourN === null) {
      // Take the provider to the first thing that is missing.
      requestAnimationFrame(() => (formRef.current?.querySelector('[aria-invalid="true"], [data-missing="true"] button') as HTMLElement | null)?.focus());
      return;
    }
    const items = [{ type: 'labour', description: lang === 'es' ? 'Mano de obra' : 'Labour', qty: 1, unitPrice: labourN, amountAwg: labourN }];
    if (materialsN && materialsN > 0) items.push({ type: 'materials', description: lang === 'es' ? 'Materiales' : 'Materials', qty: 1, unitPrice: materialsN, amountAwg: materialsN });
    onSubmit({
      responseType: 'quote',
      quoteTitle: title,
      lineItemsJson: items,
      totalClientPrice: total,
      whatsIncluded: null, whatsExcluded: null, estimatedDuration: null,
      earliestAvailability: when.trim(),
      paymentTerms: null, depositRequired: null, warrantyInfo: null, quoteExpiresAt: null,
      providerNotes: showNote && note.trim() ? note.trim() : null,
    });
  };

  const chip = (on: boolean) => [
    'inline-flex min-h-11 items-center rounded-full border-2 px-4 text-[15px] font-semibold transition-[background-color,border-color,color] duration-150',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-hasi-turquoise',
    on ? 'border-hasi-navy bg-hasi-navy text-white' : 'border-hasi-line bg-white text-hasi-navy hover:border-[#CFC6B5]',
  ].join(' ');
  const addLink = 'inline-flex min-h-11 items-center gap-1.5 rounded-full px-1 text-[15px] font-semibold text-hasi-aqua-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-hasi-turquoise';

  return (
    <form ref={formRef} className="space-y-6" onSubmit={e => { e.preventDefault(); send(); }} noValidate>
      <AmountField
        id={`${uid}-labour`}
        label={t('pw.q.labour')}
        hint={t('pw.q.labourHint')}
        value={labour}
        onChange={setLabour}
        error={labourBad || (tried && labourN === null) ? t('pw.q.badAmount') : undefined}
      />

      {showMaterials ? (
        <div className="relative">
          <AmountField id={`${uid}-mat`} label={t('pw.q.materials')} hint={t('pw.q.materialsHint')} value={materials} onChange={setMaterials} autoFocus error={materialsBad ? t('pw.q.badAmount') : undefined} />
          <button type="button" onClick={() => { setShowMaterials(false); setMaterials(''); }} aria-label={t('pw.q.removeMaterials')} className="absolute right-0 top-0 flex h-11 w-11 items-center justify-center rounded-full text-muted-foreground hover:bg-hasi-sand focus-visible:outline-2 focus-visible:outline-hasi-turquoise">
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
      ) : (
        <button type="button" className={addLink} onClick={() => setShowMaterials(true)}><Plus className="h-4 w-4" aria-hidden="true" />{t('pw.q.addMaterials')}</button>
      )}

      <fieldset data-missing={tried && when.trim().length < 2}>
        <legend className="font-display text-base font-semibold text-hasi-navy">{t('pw.q.when')}</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {days.map(d => (
            <button key={d.label} type="button" aria-pressed={!otherDay && when === d.value} className={chip(!otherDay && when === d.value)} onClick={() => { setOtherDay(false); setWhen(d.value); }}>{d.label}</button>
          ))}
          <button type="button" aria-pressed={otherDay} className={chip(otherDay)} onClick={() => { setOtherDay(true); if (days.some(d => d.value === when)) setWhen(''); }}>{t('pw.q.otherDay')}</button>
        </div>
        {otherDay && (
          <input
            autoFocus
            value={when}
            onChange={e => setWhen(e.target.value.slice(0, 80))}
            aria-label={t('pw.q.when')}
            placeholder={t('pw.q.otherDayPlaceholder')}
            className="mt-2 h-12 w-full rounded-[14px] border-2 border-hasi-line bg-white px-4 text-base text-hasi-navy outline-none transition-[border-color] duration-150 placeholder:text-muted-foreground focus:border-hasi-turquoise"
          />
        )}
        {tried && when.trim().length < 2 && <p role="alert" className="mt-1 text-sm text-red-700">{t('pw.q.needWhen')}</p>}
      </fieldset>

      {showNote ? (
        <div>
          <label htmlFor={`${uid}-note`} className="block font-display text-base font-semibold text-hasi-navy">{t('pw.q.note')}</label>
          <textarea
            id={`${uid}-note`}
            autoFocus
            rows={3}
            value={note}
            onChange={e => setNote(e.target.value.slice(0, 1000))}
            placeholder={t('pw.q.notePlaceholder')}
            className="mt-2 w-full rounded-[14px] border-2 border-hasi-line bg-white px-4 py-3 text-base text-hasi-navy outline-none transition-[border-color] duration-150 placeholder:text-muted-foreground focus:border-hasi-turquoise"
          />
        </div>
      ) : (
        <button type="button" className={addLink} onClick={() => setShowNote(true)}><Plus className="h-4 w-4" aria-hidden="true" />{t('pw.q.addNote')}</button>
      )}

      {/* What it means in money, in one glance */}
      <div aria-live="polite">
        {total > 0 && (
          <div className="rounded-[16px] bg-hasi-sand px-4 py-3">
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-[15px] text-[#3E546A]">{t('pw.q.customerPays')}</span>
              <span className="font-display text-xl font-bold tabular-nums text-hasi-navy">{awg(total)}</span>
            </div>
            {fee && (
              <div className="mt-1 flex items-baseline justify-between gap-3 text-sm">
                <span className="text-[#3E546A]">{fee.hasiFee > 0 ? `${t('pw.q.youReceive')} · ${t('pw.q.hasiFee')} ${awg(fee.hasiFee)}` : `${t('pw.q.youReceive')} · ${t('pw.q.noFee')}`}</span>
                <span className="font-semibold tabular-nums text-hasi-aqua-ink">{awg(fee.providerReceives)}</span>
              </div>
            )}
          </div>
        )}
      </div>

      <button
        type="submit"
        disabled={loading}
        className="flex h-14 w-full items-center justify-center gap-2 rounded-[14px] bg-hasi-navy px-4 font-display text-lg font-semibold text-white transition-[background-color] duration-150 hover:bg-hasi-deep-blue focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-hasi-turquoise disabled:opacity-60"
      >
        {loading && <Loader2 className="h-5 w-5 animate-spin motion-reduce:animate-none" aria-hidden="true" />}
        {submitLabel ?? t('pw.q.send')}
      </button>

      <p className="text-center">
        <button type="button" onClick={() => onMore(draft())} className="min-h-11 text-sm font-semibold text-muted-foreground underline-offset-4 hover:text-hasi-navy hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-hasi-turquoise">
          {t('pw.q.more')}
        </button>
      </p>
    </form>
  );
}

/** Turn the simple form's values into the full form's starting values. */
export function draftToQuote(d: QuickQuoteDraft, title: string, lang: string) {
  const labour = parseAmount(d.labour), materials = d.materials ? parseAmount(d.materials) : null;
  const items: { type: string; description: string; qty: number; unitPrice: number }[] = [];
  if (labour) items.push({ type: 'labour', description: lang === 'es' ? 'Mano de obra' : 'Labour', qty: 1, unitPrice: labour });
  if (materials) items.push({ type: 'materials', description: lang === 'es' ? 'Materiales' : 'Materials', qty: 1, unitPrice: materials });
  return {
    id: 'draft', status: 'draft', quoteTitle: title, lineItemsJson: items.length ? JSON.stringify(items) : null,
    totalClientPrice: null, whatsIncluded: null, whatsExcluded: null, estimatedDuration: null,
    earliestAvailability: d.when || null, paymentTerms: null, depositRequired: null, warrantyInfo: null,
    quoteExpiresAt: null, providerNotes: d.note || null,
  };
}

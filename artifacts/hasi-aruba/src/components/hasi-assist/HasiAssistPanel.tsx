/**
 * HasiAssistPanel — self-contained AI writing-assist panel for the provider portal.
 *
 * Two-phase flow (mirrors the backend):
 *  Phase 1 (confirmed: false) → local sanitize preview, user reviews & confirms
 *  Phase 2 (confirmed: true)  → AI draft generated, user approves & populates field
 *
 * Translation runs the same two-phase flow against /api/hasi-assist/translate:
 *  Translate-phase 1 → show sanitized translation preview, require confirmation
 *  Translate-phase 2 → AI translation generated, replaces draft text
 *
 * All text labels are bilingual (English / Spanish) inline.
 * Checkbox IDs are scoped per panel instance via useId().
 */

import { useState, useEffect, useId } from 'react';
import { Sparkles, Loader2, CheckCircle2, X, Languages } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { useAuth } from '@/contexts/auth-context';

// ─── Settings singleton ───────────────────────────────────────────────────────

export interface AssistSettings {
  assistEnabled: boolean;
  assistJobEnabled: boolean;
  assistProviderEnabled: boolean;
  assistCompletionEnabled: boolean;
  assistTranslationEnabled: boolean;
}

let _cache: { data: AssistSettings | null; fetching: boolean } = { data: null, fetching: false };
const _listeners = new Set<(s: AssistSettings | null) => void>();

async function ensureSettings(token: string): Promise<void> {
  if (_cache.data || _cache.fetching) return;
  _cache.fetching = true;
  try {
    const r = await fetch('/api/hasi-assist/settings', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (r.ok) {
      _cache.data = await r.json();
    }
  } catch { /* network error – show buttons anyway */ }
  _cache.fetching = false;
  _listeners.forEach(fn => fn(_cache.data));
}

export function useHasiAssistSettings() {
  const { token } = useAuth();
  // undefined = not yet loaded, null = fetch failed, object = loaded
  const [settings, setSettings] = useState<AssistSettings | null | undefined>(
    _cache.data !== null ? _cache.data : undefined,
  );

  useEffect(() => {
    if (!token) return;
    if (_cache.data) { setSettings(_cache.data); return; }
    _listeners.add(setSettings);
    ensureSettings(token);
    return () => { _listeners.delete(setSettings); };
  }, [token]);

  return settings;
}

// ─── Types ────────────────────────────────────────────────────────────────────

type PanelPhase =
  | 'idle'
  | 'notes'
  | 'loading-preview'
  | 'preview'
  | 'loading-draft'
  | 'draft'
  | 'approved';

/** Sub-phases for the translation flow inside the draft-approval panel */
type TranslatePhase = 'idle' | 'loading-preview' | 'preview' | 'loading-translate';

interface PreviewResult {
  sanitizedText: string;
  redactedTypes: string[];
  previewToken: string;
}

interface DraftResult {
  eventId: string;
  text: string;
}

export interface HasiAssistPanelProps {
  /** API endpoint suffix, e.g. 'provider-response' */
  endpoint: string;
  /** Which platform settings toggle gates this button */
  featureFlag: keyof Pick<AssistSettings, 'assistProviderEnabled' | 'assistCompletionEnabled' | 'assistTranslationEnabled'>;
  /** Bilingual button label */
  buttonLabel: string;
  /** Optional bilingual placeholder for the notes textarea */
  notesPlaceholder?: string;
  /** Called with the approved text so the parent field can be populated */
  onApprove: (text: string) => void;
  /** Optional record the user is working on — used for backend ownership checks */
  relatedRecordId?: string | null;
  /** Extract the primary string from the structured AI response */
  extractText: (draft: unknown) => string;
  /** Completion description requires an extra "I confirm this work" checkbox */
  requireCompletionConfirmation?: boolean;
  /** Show the Translate sub-flow in the draft approval panel */
  showTranslate?: boolean;
  /** Extra class on the outer wrapper */
  className?: string;
}

// ─── Component ────────────────────────────────────────────────────────────────

export function HasiAssistPanel({
  endpoint,
  featureFlag,
  buttonLabel,
  notesPlaceholder,
  onApprove,
  relatedRecordId,
  extractText,
  requireCompletionConfirmation = false,
  showTranslate = true,
  className,
}: HasiAssistPanelProps) {
  const { token } = useAuth();
  const settings = useHasiAssistSettings();
  const uid = useId(); // unique prefix for all checkbox IDs in this instance

  // ── Main assist state ────────────────────────────────────────────────────
  const [phase, setPhase] = useState<PanelPhase>('idle');
  const [notes, setNotes] = useState('');
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [previewConfirmed, setPreviewConfirmed] = useState(false);
  const [draftResult, setDraftResult] = useState<DraftResult | null>(null);
  const [completionConfirmed, setCompletionConfirmed] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // ── Translation sub-state ────────────────────────────────────────────────
  const [showTranslatePanel, setShowTranslatePanel] = useState(false);
  const [targetLang, setTargetLang] = useState<'en' | 'es' | 'pap'>('es');
  const [translatePhase, setTranslatePhase] = useState<TranslatePhase>('idle');
  const [translatePreview, setTranslatePreview] = useState<PreviewResult | null>(null);
  const [translatePreviewConfirmed, setTranslatePreviewConfirmed] = useState(false);
  const [translateError, setTranslateError] = useState(false);

  const authHeader = () => ({ Authorization: `Bearer ${token ?? ''}` });

  // Gate: hide when settings loaded and flag is off
  const isDisabled = settings !== undefined
    && (!settings?.assistEnabled || !settings?.[featureFlag]);
  if (isDisabled) return null;

  const reset = () => {
    setPhase('idle');
    setNotes('');
    setPreview(null);
    setPreviewConfirmed(false);
    setDraftResult(null);
    setCompletionConfirmed(false);
    setError(null);
    setShowTranslatePanel(false);
    setTranslatePhase('idle');
    setTranslatePreview(null);
    setTranslatePreviewConfirmed(false);
    setTranslateError(false);
  };

  const resetTranslate = () => {
    setShowTranslatePanel(false);
    setTranslatePhase('idle');
    setTranslatePreview(null);
    setTranslatePreviewConfirmed(false);
    setTranslateError(false);
  };

  // ── Phase 1: preview (sanitize only) ─────────────────────────────────────
  const handlePreview = async () => {
    if (!notes.trim()) return;
    setPhase('loading-preview');
    setError(null);
    try {
      const r = await fetch(`/api/hasi-assist/${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader() },
        body: JSON.stringify({
          text: notes.trim(),
          confirmed: false,
          ...(relatedRecordId ? { relatedRecordId } : {}),
        }),
      });
      if (!r.ok) throw new Error('preview_failed');
      const d = await r.json();
      setPreview({ sanitizedText: d.sanitizedText, redactedTypes: d.redactedTypes ?? [], previewToken: d.previewToken });
      setPhase('preview');
    } catch {
      setError('unavailable');
      setPhase('notes');
    }
  };

  // ── Phase 2: generate AI draft ────────────────────────────────────────────
  const handleGenerate = async () => {
    if (!preview || !previewConfirmed) return;
    setPhase('loading-draft');
    setError(null);
    try {
      const r = await fetch(`/api/hasi-assist/${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader() },
        body: JSON.stringify({
          text: notes.trim(),
          sanitizedText: preview.sanitizedText,
          previewToken: preview.previewToken,
          confirmed: true,
          ...(relatedRecordId ? { relatedRecordId } : {}),
        }),
      });
      if (!r.ok) throw new Error('generate_failed');
      const d = await r.json();
      setDraftResult({ eventId: d.eventId, text: extractText(d.draft) });
      setPhase('draft');
    } catch {
      setError('unavailable');
      setPhase('preview');
    }
  };

  // ── Approve draft → populate field ────────────────────────────────────────
  const handleApprove = () => {
    if (!draftResult) return;
    if (requireCompletionConfirmation && !completionConfirmed) return;
    onApprove(draftResult.text);
    // Record approval — fire and forget
    fetch('/api/hasi-assist/record-approval', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeader() },
      body: JSON.stringify({ eventId: draftResult.eventId, finalApprovedText: draftResult.text }),
    }).catch(() => {});
    setPhase('approved');
  };

  // ── Translation phase 1: sanitize preview ────────────────────────────────
  const handleTranslatePreview = async () => {
    if (!draftResult) return;
    setTranslatePhase('loading-preview');
    setTranslateError(false);
    try {
      const r = await fetch('/api/hasi-assist/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader() },
        body: JSON.stringify({ text: draftResult.text, targetLanguage: targetLang, confirmed: false }),
      });
      if (!r.ok) throw new Error('translate_preview');
      const d = await r.json();
      setTranslatePreview({ sanitizedText: d.sanitizedText, redactedTypes: d.redactedTypes ?? [], previewToken: d.previewToken });
      setTranslatePreviewConfirmed(false);
      setTranslatePhase('preview');
    } catch {
      setTranslateError(true);
      setTranslatePhase('idle');
    }
  };

  // ── Translation phase 2: generate translation ─────────────────────────────
  const handleTranslateGenerate = async () => {
    if (!draftResult || !translatePreview || !translatePreviewConfirmed) return;
    setTranslatePhase('loading-translate');
    setTranslateError(false);
    try {
      const r = await fetch('/api/hasi-assist/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeader() },
        body: JSON.stringify({
          text: draftResult.text,
          sanitizedText: translatePreview.sanitizedText,
          previewToken: translatePreview.previewToken,
          targetLanguage: targetLang,
          confirmed: true,
        }),
      });
      if (!r.ok) throw new Error('translate_generate');
      const d = await r.json();
      const translated = (d.draft as { translatedText: string }).translatedText;
      setDraftResult({ eventId: d.eventId, text: translated });
      resetTranslate();
    } catch {
      setTranslateError(true);
      setTranslatePhase('preview');
    }
  };

  // ── idle: just the trigger button ────────────────────────────────────────
  if (phase === 'idle') {
    return (
      <button
        type="button"
        onClick={() => setPhase('notes')}
        className={`inline-flex items-center gap-1.5 text-xs text-secondary hover:text-secondary/75 font-medium transition-colors${className ? ' ' + className : ''}`}
      >
        <Sparkles className="h-3.5 w-3.5 shrink-0" />
        {buttonLabel}
      </button>
    );
  }

  // ── approved: lightweight notice ─────────────────────────────────────────
  if (phase === 'approved') {
    return (
      <div className="flex items-center gap-1.5 text-xs text-secondary py-0.5">
        <Sparkles className="h-3.5 w-3.5 shrink-0" />
        <span>Draft created by Hasi Assist / Borrador creado por Hasi Assist</span>
        <button type="button" onClick={reset} className="ml-auto text-muted-foreground hover:text-foreground p-0.5">
          <X className="h-3 w-3" />
        </button>
      </div>
    );
  }

  // ── panel ─────────────────────────────────────────────────────────────────
  return (
    <div className={`rounded-xl border border-secondary/25 bg-gradient-to-br from-secondary/5 to-transparent p-3 space-y-3${className ? ' ' + className : ''}`}>
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-[11px] font-semibold text-secondary uppercase tracking-wide">
          <Sparkles className="h-3.5 w-3.5" />
          Hasi Assist
        </span>
        <button type="button" onClick={reset} className="text-muted-foreground hover:text-foreground">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* ── Notes phase ── */}
      {(phase === 'notes' || phase === 'loading-preview') && (
        <>
          <Textarea
            value={notes}
            onChange={e => setNotes(e.target.value)}
            placeholder={notesPlaceholder ?? 'Add your rough notes… / Agrega tus notas aquí…'}
            rows={3}
            className="text-sm resize-none"
            disabled={phase === 'loading-preview'}
          />
          {error && <AssistError />}
          <Button
            size="sm"
            className="w-full gap-1.5 bg-secondary hover:bg-secondary/90 text-white"
            onClick={handlePreview}
            disabled={phase === 'loading-preview' || !notes.trim()}
          >
            {phase === 'loading-preview'
              ? <><Loader2 className="h-3.5 w-3.5 animate-spin" />Hasi Assist is organizing your wording… / Hasi Assist está organizando tu redacción…</>
              : <><Sparkles className="h-3.5 w-3.5" />Preview / Vista previa</>
            }
          </Button>
        </>
      )}

      {/* ── Preview + confirmation phase ── */}
      {(phase === 'preview' || phase === 'loading-draft') && preview && (
        <>
          <div className="space-y-1.5">
            <p className="text-[11px] text-muted-foreground font-medium">
              Text that will be sent to AI / Texto que se enviará a la IA:
            </p>
            <div className="bg-background border rounded-lg px-3 py-2 text-sm whitespace-pre-wrap max-h-36 overflow-y-auto font-mono text-xs leading-relaxed">
              {preview.sanitizedText}
            </div>
            {preview.redactedTypes.length > 0 && (
              <p className="text-[10px] text-muted-foreground">
                Protected values replaced with placeholders / Valores protegidos reemplazados: {preview.redactedTypes.join(', ')}
              </p>
            )}
          </div>

          <div className="flex items-start gap-2">
            <Checkbox
              id={`${uid}-preview-confirm`}
              checked={previewConfirmed}
              onCheckedChange={v => setPreviewConfirmed(Boolean(v))}
              disabled={phase === 'loading-draft'}
              className="mt-0.5"
            />
            <Label htmlFor={`${uid}-preview-confirm`} className="text-xs leading-relaxed cursor-pointer">
              I confirm the preview above is ready to send to Hasi Assist / Confirmo que la vista previa está lista para enviar a Hasi Assist
            </Label>
          </div>

          {error && <AssistError />}

          <Button
            size="sm"
            className="w-full gap-1.5 bg-secondary hover:bg-secondary/90 text-white"
            onClick={handleGenerate}
            disabled={!previewConfirmed || phase === 'loading-draft'}
          >
            {phase === 'loading-draft'
              ? <><Loader2 className="h-3.5 w-3.5 animate-spin" />Hasi Assist is organizing your wording… / Hasi Assist está organizando…</>
              : <><Sparkles className="h-3.5 w-3.5" />Get draft from Hasi Assist / Obtener borrador</>
            }
          </Button>

          <button type="button" onClick={() => setPhase('notes')} className="text-xs text-muted-foreground hover:text-foreground">
            ← Back / Atrás
          </button>
        </>
      )}

      {/* ── Draft approval phase ── */}
      {phase === 'draft' && draftResult && (
        <>
          <div className="space-y-1.5">
            <p className="text-[11px] text-muted-foreground font-medium">
              Hasi Assist draft / Borrador de Hasi Assist:
            </p>
            <div className="bg-background border border-secondary/20 rounded-lg px-3 py-2 text-sm whitespace-pre-wrap max-h-52 overflow-y-auto leading-relaxed">
              {draftResult.text}
            </div>
          </div>

          {/* Completion description confirmation */}
          {requireCompletionConfirmation && (
            <div className="flex items-start gap-2 p-2 rounded-lg bg-amber-50 border border-amber-200">
              <Checkbox
                id={`${uid}-completion-confirm`}
                checked={completionConfirmed}
                onCheckedChange={v => setCompletionConfirmed(Boolean(v))}
                className="mt-0.5"
              />
              <Label htmlFor={`${uid}-completion-confirm`} className="text-xs leading-relaxed cursor-pointer text-amber-800">
                I confirm that this description accurately represents the work I performed. / Confirmo que esta descripción representa con precisión el trabajo que realicé.
              </Label>
            </div>
          )}

          {/* Translation sub-panel — gated by showTranslate prop + assistTranslationEnabled setting */}
          {showTranslate && settings?.assistTranslationEnabled && (
            <div className="rounded-lg border border-dashed border-secondary/30 p-2.5 space-y-2.5">
              {/* Step 0: language picker + trigger */}
              {!showTranslatePanel ? (
                <button
                  type="button"
                  onClick={() => setShowTranslatePanel(true)}
                  className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-secondary transition-colors"
                >
                  <Languages className="h-3.5 w-3.5" />
                  Translate with Hasi Assist / Traducir con Hasi Assist
                </button>
              ) : (
                <>
                  {/* Language selector row — always visible inside the panel */}
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={targetLang}
                      onChange={e => {
                        setTargetLang(e.target.value as 'en' | 'es' | 'pap');
                        // Reset to idle if language changes after a preview
                        if (translatePhase === 'preview') {
                          setTranslatePhase('idle');
                          setTranslatePreview(null);
                          setTranslatePreviewConfirmed(false);
                        }
                      }}
                      disabled={translatePhase === 'loading-preview' || translatePhase === 'loading-translate'}
                      className="h-7 rounded-md border text-xs px-2 bg-background"
                    >
                      <option value="en">English</option>
                      <option value="es">Español</option>
                      <option value="pap">Papiamento</option>
                    </select>

                    {/* Phase 1 trigger */}
                    {translatePhase === 'idle' && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs gap-1"
                        onClick={handleTranslatePreview}
                      >
                        <Languages className="h-3 w-3" />
                        Preview translation / Vista previa traducción
                      </Button>
                    )}

                    {/* Loading spinners */}
                    {(translatePhase === 'loading-preview' || translatePhase === 'loading-translate') && (
                      <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                        <Loader2 className="h-3 w-3 animate-spin" />
                        {translatePhase === 'loading-preview'
                          ? 'Checking text… / Revisando texto…'
                          : 'Translating… / Traduciendo…'}
                      </span>
                    )}

                    <button
                      type="button"
                      onClick={resetTranslate}
                      disabled={translatePhase === 'loading-preview' || translatePhase === 'loading-translate'}
                      className="text-xs text-muted-foreground hover:text-foreground disabled:opacity-40"
                    >
                      Cancel
                    </button>
                  </div>

                  {/* Phase 1 result: sanitized translation preview + confirmation */}
                  {translatePhase === 'preview' && translatePreview && (
                    <div className="space-y-2">
                      <div className="space-y-1">
                        <p className="text-[11px] text-muted-foreground font-medium">
                          Text to be translated / Texto a traducir:
                        </p>
                        <div className="bg-background border rounded-lg px-3 py-2 font-mono text-xs whitespace-pre-wrap max-h-28 overflow-y-auto leading-relaxed">
                          {translatePreview.sanitizedText}
                        </div>
                        {translatePreview.redactedTypes.length > 0 && (
                          <p className="text-[10px] text-muted-foreground">
                            Protected values replaced / Valores protegidos reemplazados: {translatePreview.redactedTypes.join(', ')}
                          </p>
                        )}
                      </div>

                      <div className="flex items-start gap-2">
                        <Checkbox
                          id={`${uid}-translate-confirm`}
                          checked={translatePreviewConfirmed}
                          onCheckedChange={v => setTranslatePreviewConfirmed(Boolean(v))}
                          className="mt-0.5"
                        />
                        <Label htmlFor={`${uid}-translate-confirm`} className="text-xs leading-relaxed cursor-pointer">
                          I confirm this text is ready to translate / Confirmo que este texto está listo para traducir
                        </Label>
                      </div>

                      <Button
                        size="sm"
                        variant="outline"
                        className="w-full h-7 text-xs gap-1"
                        onClick={handleTranslateGenerate}
                        disabled={!translatePreviewConfirmed}
                      >
                        <Languages className="h-3 w-3" />
                        Translate / Traducir
                      </Button>

                      <button
                        type="button"
                        onClick={() => { setTranslatePhase('idle'); setTranslatePreview(null); }}
                        className="text-xs text-muted-foreground hover:text-foreground"
                      >
                        ← Back / Atrás
                      </button>
                    </div>
                  )}

                  {translateError && (
                    <p className="text-xs text-destructive">
                      Hasi Assist is temporarily unavailable. / Hasi Assist no está disponible en este momento.
                    </p>
                  )}
                </>
              )}
            </div>
          )}

          {error && <AssistError />}

          <Button
            size="sm"
            className="w-full gap-1.5 bg-secondary hover:bg-secondary/90 text-white"
            onClick={handleApprove}
            disabled={requireCompletionConfirmation && !completionConfirmed}
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            Approve and use / Aprobar y usar
          </Button>

          <button type="button" onClick={() => setPhase('preview')} className="text-xs text-muted-foreground hover:text-foreground">
            ← Back / Atrás
          </button>
        </>
      )}
    </div>
  );
}

// ─── Error banner ─────────────────────────────────────────────────────────────

function AssistError() {
  return (
    <p className="text-xs text-destructive bg-destructive/5 border border-destructive/15 rounded-lg px-3 py-2 leading-relaxed">
      Hasi Assist is temporarily unavailable. Your work has not been affected. / Hasi Assist no está disponible en este momento. Tu trabajo no se ha visto afectado.
    </p>
  );
}

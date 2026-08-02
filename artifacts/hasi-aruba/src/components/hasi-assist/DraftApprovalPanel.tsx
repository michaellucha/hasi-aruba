import { useState } from 'react';
import { Sparkles, RefreshCw, Trash2, CheckCheck, ChevronDown, ChevronUp } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';

// ─── Types ───────────────────────────────────────────────────────────────────

export interface DraftFields {
  title: string;
  description: string;
  /** Technician instructions / key tasks */
  keyTasks: string[];
  /** Suggested property name extracted from the raw text */
  propertyName?: string;
}

interface DraftApprovalPanelProps {
  draft: DraftFields;
  sanitizedText: string;
  onApprove: (fields: DraftFields) => void;
  onTryAgain: () => void;
  onDiscard: () => void;
  loading?: boolean;
  className?: string;
}

// ─── Component ───────────────────────────────────────────────────────────────

export function DraftApprovalPanel({
  draft,
  sanitizedText,
  onApprove,
  onTryAgain,
  onDiscard,
  loading,
  className,
}: DraftApprovalPanelProps) {
  const [editedDraft, setEditedDraft] = useState<DraftFields>({ ...draft });
  const [showOriginal, setShowOriginal] = useState(false);
  const [editingKey, setEditingKey] = useState<number | null>(null);
  const [newTask, setNewTask] = useState('');

  function updateTitle(title: string) {
    setEditedDraft((d) => ({ ...d, title }));
  }
  function updateDescription(description: string) {
    setEditedDraft((d) => ({ ...d, description }));
  }
  function updateTask(i: number, value: string) {
    setEditedDraft((d) => {
      const tasks = [...d.keyTasks];
      tasks[i] = value;
      return { ...d, keyTasks: tasks };
    });
  }
  function removeTask(i: number) {
    setEditedDraft((d) => ({
      ...d,
      keyTasks: d.keyTasks.filter((_, idx) => idx !== i),
    }));
  }
  function addTask() {
    if (!newTask.trim()) return;
    setEditedDraft((d) => ({ ...d, keyTasks: [...d.keyTasks, newTask.trim()] }));
    setNewTask('');
  }

  return (
    <div
      className={cn(
        'rounded-xl border border-[var(--hasi-turquoise)]/30 bg-[var(--hasi-light-aqua)]/40 overflow-hidden',
        className,
      )}
    >
      {/* Header */}
      <div className="flex items-center gap-3 px-4 py-3 border-b border-[var(--hasi-turquoise)]/20 bg-[var(--hasi-light-aqua)]">
        <div className="flex h-7 w-7 items-center justify-center rounded-xl bg-[var(--hasi-turquoise)]/20">
          <Sparkles className="h-4 w-4 text-[var(--hasi-turquoise)]" />
        </div>
        <div>
          <p className="text-sm font-semibold text-[var(--hasi-navy)]">
            Hasi Assist Draft / Borrador de Hasi Assist
          </p>
          <p className="text-[11px] text-muted-foreground">
            Review and edit each field before approving
            {' / '}Revisa y edita cada campo antes de aprobar
          </p>
        </div>
      </div>

      <div className="p-4 space-y-4">

        {/* Property name — only shown when AI suggested one */}
        {editedDraft.propertyName !== undefined && (
          <div className="space-y-1">
            <Label className="text-xs font-medium">
              Property Name / Nombre de propiedad
            </Label>
            <Input
              value={editedDraft.propertyName}
              onChange={(e) => setEditedDraft((d) => ({ ...d, propertyName: e.target.value }))}
              className="bg-background"
              placeholder="e.g. Eagle Beach Resort"
            />
            <p className="text-[10px] text-muted-foreground">Suggested by Hasi Assist — edit if needed / Sugerido por Hasi Assist — edita si es necesario</p>
          </div>
        )}

        {/* Title */}
        <div className="space-y-1">
          <Label className="text-xs font-medium">
            Job Title / Título del trabajo
          </Label>
          <Input
            value={editedDraft.title}
            onChange={(e) => updateTitle(e.target.value)}
            className="bg-background"
            placeholder="Job title…"
          />
        </div>

        {/* Professional description */}
        <div className="space-y-1">
          <Label className="text-xs font-medium">
            Professional Description / Descripción profesional
          </Label>
          <textarea
            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm min-h-[100px] resize-y focus:outline-none focus:ring-2 focus:ring-[var(--hasi-turquoise)]"
            value={editedDraft.description}
            onChange={(e) => updateDescription(e.target.value)}
            placeholder="Description…"
          />
        </div>

        {/* Key tasks / Technician instructions */}
        {(editedDraft.keyTasks.length > 0 || true) && (
          <div className="space-y-1.5">
            <Label className="text-xs font-medium">
              Technician Instructions / Instrucciones para el técnico
            </Label>
            <div className="space-y-1.5">
              {editedDraft.keyTasks.map((task, i) => (
                <div key={i} className="flex items-start gap-2">
                  <span className="text-xs text-muted-foreground mt-2.5 w-4 shrink-0 text-right">{i + 1}.</span>
                  {editingKey === i ? (
                    <>
                      <Input
                        value={task}
                        onChange={(e) => updateTask(i, e.target.value)}
                        onBlur={() => setEditingKey(null)}
                        autoFocus
                        className="flex-1 h-8 text-xs bg-background"
                      />
                    </>
                  ) : (
                    <button
                      type="button"
                      className="flex-1 text-left text-xs rounded px-2 py-1.5 hover:bg-muted/50 transition-colors"
                      onClick={() => setEditingKey(i)}
                    >
                      {task}
                    </button>
                  )}
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 w-7 p-0 text-muted-foreground hover:text-destructive shrink-0 mt-0.5"
                    onClick={() => removeTask(i)}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              ))}
            </div>
            {/* Add task */}
            <div className="flex items-center gap-2 mt-1">
              <span className="text-xs text-muted-foreground w-4 shrink-0 text-right">+</span>
              <Input
                value={newTask}
                onChange={(e) => setNewTask(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addTask(); } }}
                placeholder="Add instruction… / Agregar instrucción…"
                className="flex-1 h-8 text-xs bg-background"
              />
              <Button type="button" variant="outline" size="sm" className="h-8 text-xs shrink-0" onClick={addTask}>
                Add
              </Button>
            </div>
          </div>
        )}

        {/* Original sanitized text (collapsible) */}
        <div className="rounded-lg border border-border overflow-hidden">
          <button
            type="button"
            className="flex w-full items-center justify-between px-3 py-2 bg-muted/30 hover:bg-muted/50 transition-colors text-xs text-muted-foreground"
            onClick={() => setShowOriginal((v) => !v)}
          >
            <span>Original sanitized text / Texto original sanitizado</span>
            {showOriginal ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
          {showOriginal && (
            <div className="px-3 py-2 text-xs text-muted-foreground whitespace-pre-wrap max-h-40 overflow-y-auto bg-muted/10">
              {sanitizedText}
            </div>
          )}
        </div>

        {/* Actions */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onDiscard}
            disabled={loading}
            className="text-muted-foreground gap-1.5"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Discard / Descartar
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onTryAgain}
            disabled={loading}
            className="gap-1.5"
          >
            <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
            Try again / Intentar de nuevo
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => onApprove(editedDraft)}
            disabled={loading || !editedDraft.title.trim()}
            className="bg-[var(--hasi-turquoise)] hover:bg-[var(--hasi-turquoise)]/90 text-white gap-1.5 ml-auto"
          >
            <CheckCheck className="h-3.5 w-3.5" />
            Approve and use / Aprobar y usar
          </Button>
        </div>
      </div>
    </div>
  );
}

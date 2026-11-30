/**
 * Editable list of { description, price } lines on the provider completion forms
 * (quick-log page and the provider portal job page). Used for two lists:
 *  - Work done: the provider's split of the labour amount (e.g. per AC unit).
 *  - Materials: parts bought, added on top of labour.
 * A row the provider started but did not finish is flagged instead of being
 * dropped silently on submit.
 */
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export type LineItem = { label: string; amount: number };

/** Rows with anything typed in them; fully blank rows are ignored. */
export const filledLineItems = (items: LineItem[]): LineItem[] =>
  items.filter(item => item.label.trim() || item.amount > 0);

/** A started row is missing its description or its price. */
export const isIncompleteLineItem = (item: LineItem): boolean =>
  (Boolean(item.label.trim()) || item.amount > 0) && (!item.label.trim() || !(item.amount > 0));

export const hasIncompleteLineItems = (items: LineItem[]): boolean => items.some(isIncompleteLineItem);

export const lineItemsTotal = (items: LineItem[]): number =>
  Math.round(items.reduce((sum, item) => sum + (item.amount || 0), 0) * 100) / 100;

/** Trimmed, cent-rounded rows ready to send to the API. */
export const lineItemsForSubmit = (items: LineItem[]): LineItem[] =>
  filledLineItems(items).map(item => ({ label: item.label.trim(), amount: Math.round(item.amount * 100) / 100 }));

type Props = {
  id: string;
  title: string;
  hint?: string;
  items: LineItem[];
  onChange: (items: LineItem[]) => void;
  addLabel: string;
  labelPlaceholder: string;
  incompleteMessage: string;
  disabled?: boolean;
  /** Label size; defaults to the small form label used on the provider portal. */
  titleClassName?: string;
};

export function LineItemsEditor({ id, title, hint, items, onChange, addLabel, labelPlaceholder, incompleteMessage, disabled, titleClassName = 'text-xs' }: Props) {
  const update = (index: number, patch: Partial<LineItem>) =>
    onChange(items.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  const showIncomplete = hasIncompleteLineItems(items);

  return (
    <div className="space-y-2" role="group" aria-labelledby={`${id}-title`}>
      <div className="space-y-0.5">
        <Label id={`${id}-title`} className={titleClassName}>{title}</Label>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
      {items.map((item, i) => {
        const incomplete = isIncompleteLineItem(item);
        return (
          <div key={i} className="flex gap-2">
            <Input
              value={item.label}
              onChange={e => update(i, { label: e.target.value })}
              placeholder={labelPlaceholder}
              aria-label={`${title}: ${labelPlaceholder} ${i + 1}`}
              aria-invalid={incomplete && !item.label.trim() ? true : undefined}
              className="text-sm flex-1 min-w-0"
              maxLength={200}
              disabled={disabled}
            />
            <Input
              type="number"
              inputMode="decimal"
              min="0"
              step="0.01"
              value={item.amount || ''}
              onChange={e => update(i, { amount: parseFloat(e.target.value) || 0 })}
              placeholder="0.00"
              aria-label={`${title}: AWG ${i + 1}`}
              aria-invalid={incomplete && !(item.amount > 0) ? true : undefined}
              className="text-sm w-24 sm:w-28 shrink-0"
              disabled={disabled}
            />
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="h-11 w-11 shrink-0"
              aria-label={`Remove line ${i + 1}`}
              onClick={() => onChange(items.filter((_, j) => j !== i))}
              disabled={disabled}
            >
              <Trash2 className="h-4 w-4 text-muted-foreground" />
            </Button>
          </div>
        );
      })}
      {showIncomplete && (
        <p className="text-xs text-destructive" role="alert">{incompleteMessage}</p>
      )}
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="min-h-11"
        onClick={() => onChange([...items, { label: '', amount: 0 }])}
        disabled={disabled}
      >
        <Plus className="h-3.5 w-3.5 mr-1" />
        {addLabel}
      </Button>
    </div>
  );
}

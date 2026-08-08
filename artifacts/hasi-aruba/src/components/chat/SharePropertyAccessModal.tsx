/**
 * SharePropertyAccessModal — admin dialog to share Lucha property access in chat.
 * Lets the admin confirm the property and select an expiry duration.
 */
import React, { useState } from 'react';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Key, Clock } from 'lucide-react';
import { format, addHours, endOfDay } from 'date-fns';

interface LuchaProperty {
  id: string;
  name: string;
  address: string;
  mapLink: string | null;
}

interface SharePropertyAccessModalProps {
  open: boolean;
  onClose: () => void;
  /** The Lucha property linked to this assignment */
  property: LuchaProperty;
  /** Conversation UUID — used for the API call */
  conversationId: string;
  /** Admin auth headers */
  authHeaders?: Record<string, string>;
  /** Called after successful share */
  onShared: () => void;
}

type ExpiryOption = '1h' | '4h' | '8h' | 'eod' | 'custom';

const EXPIRY_OPTIONS: { value: ExpiryOption; label: string }[] = [
  { value: '1h', label: '1 hour' },
  { value: '4h', label: '4 hours' },
  { value: '8h', label: '8 hours' },
  { value: 'eod', label: 'End of day' },
  { value: 'custom', label: 'Custom date & time' },
];

function computeExpiresAt(option: ExpiryOption, customDatetime: string): Date | null {
  const now = new Date();
  switch (option) {
    case '1h': return addHours(now, 1);
    case '4h': return addHours(now, 4);
    case '8h': return addHours(now, 8);
    case 'eod': return endOfDay(now);
    case 'custom': {
      const d = new Date(customDatetime);
      return isNaN(d.getTime()) ? null : d;
    }
    default: return null;
  }
}

export function SharePropertyAccessModal({
  open,
  onClose,
  property,
  conversationId,
  authHeaders,
  onShared,
}: SharePropertyAccessModalProps) {
  const [expiryOption, setExpiryOption] = useState<ExpiryOption>('4h');
  const [customDatetime, setCustomDatetime] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleClose = () => {
    if (loading) return;
    setExpiryOption('4h');
    setCustomDatetime('');
    setError(null);
    onClose();
  };

  const expiresAt = computeExpiresAt(expiryOption, customDatetime);
  const canShare = expiresAt !== null && expiresAt > new Date();

  const handleShare = async () => {
    if (!canShare || !expiresAt) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/jobs/${conversationId}/chat/property-access`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(authHeaders ?? {}) },
        body: JSON.stringify({ expiresAt: expiresAt.toISOString() }),
      });
      if (res.ok) {
        onShared();
        handleClose();
      } else {
        const data = await res.json().catch(() => ({}));
        setError((data as { error?: string }).error ?? 'Failed to share access. Please try again.');
      }
    } catch {
      setError('Network error. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const minDatetime = format(new Date(Date.now() + 60_000), "yyyy-MM-dd'T'HH:mm");

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) handleClose(); }}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Key className="h-5 w-5 text-teal-600" />
            Share Property Access
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-4 py-1">
          {/* Property confirmation */}
          <div className="rounded-lg bg-muted/50 px-3.5 py-3 space-y-0.5">
            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-1">Property</p>
            <p className="font-medium text-sm">{property.name}</p>
            <p className="text-xs text-muted-foreground">{property.address}</p>
          </div>

          {/* Expiry picker */}
          <div className="space-y-2">
            <Label className="flex items-center gap-1.5 text-sm font-medium">
              <Clock className="h-4 w-4" />
              Access expires after
            </Label>
            <div className="grid grid-cols-2 gap-2">
              {EXPIRY_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setExpiryOption(opt.value)}
                  className={`rounded-lg border px-3 py-2 text-sm text-left transition-colors ${
                    expiryOption === opt.value
                      ? 'border-teal-500 bg-teal-50 text-teal-800 font-medium'
                      : 'border-border bg-background hover:bg-muted/50'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {expiryOption === 'custom' && (
              <Input
                type="datetime-local"
                value={customDatetime}
                min={minDatetime}
                onChange={(e) => setCustomDatetime(e.target.value)}
                className="mt-1"
              />
            )}

            {expiresAt && (
              <p className="text-xs text-muted-foreground">
                Expires: {format(expiresAt, 'EEEE, MMM d yyyy \'at\' h:mm a')}
              </p>
            )}
          </div>

          {/* Security note */}
          <p className="text-xs text-muted-foreground leading-relaxed rounded-lg bg-amber-50 border border-amber-100 px-3 py-2">
            The provider will receive a push notification. Access codes are only visible to the assigned provider and are not shown in push previews.
          </p>

          {error && (
            <p className="text-xs text-destructive">{error}</p>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={handleClose} disabled={loading}>
            Cancel
          </Button>
          <Button onClick={handleShare} disabled={!canShare || loading}>
            {loading ? 'Sharing…' : 'Share Access'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

import { useState } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { useI18n } from '@/contexts/i18n-context';

// Valid reason values accepted by POST /api/jobs/:conversationId/messages/:messageId/report
const REASONS = [
  { value: 'inappropriate',     key: 'chat.reportReason.inappropriate' },
  { value: 'harassment',        key: 'chat.reportReason.harassment' },
  { value: 'unsafe_request',    key: 'chat.reportReason.unsafe_request' },
  { value: 'suspected_fraud',   key: 'chat.reportReason.suspected_fraud' },
  { value: 'private_information', key: 'chat.reportReason.private_information' },
  { value: 'other',             key: 'chat.reportReason.other' },
];

interface ReportMessageModalProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (reason: string, explanation?: string) => void;
  isPending?: boolean;
}

export function ReportMessageModal({ open, onClose, onSubmit, isPending }: ReportMessageModalProps) {
  const { t } = useI18n();
  const [reason, setReason] = useState('');
  const [explanation, setExplanation] = useState('');

  const handleSubmit = () => {
    if (!reason) return;
    onSubmit(reason, explanation || undefined);
  };

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{t('chat.reportMessage')}</DialogTitle>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div>
            <Label className="text-sm font-medium mb-2 block">{t('chat.reportReason')}</Label>
            <RadioGroup value={reason} onValueChange={setReason} className="space-y-2">
              {REASONS.map((r) => (
                <div key={r.value} className="flex items-center gap-2">
                  <RadioGroupItem value={r.value} id={`report-${r.value}`} />
                  <Label htmlFor={`report-${r.value}`} className="text-sm font-normal cursor-pointer">
                    {t(r.key)}
                  </Label>
                </div>
              ))}
            </RadioGroup>
          </div>

          <div>
            <Label className="text-sm font-medium mb-1.5 block">{t('chat.reportExplanation')}</Label>
            <Textarea
              value={explanation}
              onChange={(e) => setExplanation(e.target.value)}
              rows={3}
              className="text-sm resize-none"
              placeholder="Optional details…"
            />
          </div>
        </div>

        <div className="flex gap-2 justify-end pt-2">
          <Button variant="outline" onClick={onClose} disabled={isPending}>
            {t('common.cancel')}
          </Button>
          <Button
            onClick={handleSubmit}
            disabled={!reason || isPending}
            className="bg-destructive hover:bg-destructive/90 text-destructive-foreground"
          >
            {isPending ? '…' : t('chat.submitReport')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

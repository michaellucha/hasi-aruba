import { useState, useEffect, useCallback } from 'react';
import { AdminLayout } from '@/components/admin-layout';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { useAuth } from '@/contexts/auth-context';
import { Loader2, MessageSquare, Copy, Check, Send } from 'lucide-react';

interface DirectQueueItem {
  id: string;
  providerId: string;
  providerName: string | null;
  providerWhatsapp: string | null;
  assignmentId: string;
  assignmentNumber: string;
  title: string;
  assignmentType: string; // 'direct' | 'private_opportunity'
  whatsappMessage: string;
  invitedAt: string | null;
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // fallback
    }
  };
  return (
    <Button size="sm" variant="ghost" onClick={copy} className="h-7 px-2 gap-1 text-xs">
      {copied ? <><Check className="h-3 w-3 text-green-600" /> Copied</> : <><Copy className="h-3 w-3" /> Copy</>}
    </Button>
  );
}

function AssignmentTypeBadge({ type }: { type: string }) {
  if (type === 'private_opportunity') {
    return (
      <Badge variant="outline" className="text-xs border-purple-300 text-purple-700 bg-purple-50">
        Opportunity
      </Badge>
    );
  }
  return (
    <Badge variant="outline" className="text-xs border-blue-300 text-blue-700 bg-blue-50">
      Direct
    </Badge>
  );
}

export default function AdminDirectWhatsAppQueuePage() {
  const { token } = useAuth();
  const [items, setItems] = useState<DirectQueueItem[]>([]);
  const [loading, setLoading] = useState(true);

  // Mark sent confirm
  const [sentTarget, setSentTarget] = useState<DirectQueueItem | null>(null);
  const [sentLoading, setSentLoading] = useState(false);
  const [sentError, setSentError] = useState('');

  const fetchQueue = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/direct/whatsapp-queue', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = await res.json();
        setItems(Array.isArray(data) ? data : []);
      }
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => { fetchQueue(); }, [fetchQueue]);

  const confirmMarkSent = async () => {
    if (!sentTarget) return;
    setSentLoading(true);
    setSentError('');
    try {
      const res = await fetch(`/api/admin/direct/whatsapp-queue/${sentTarget.id}/mark-sent`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        setItems(prev => prev.filter(i => i.id !== sentTarget.id));
        setSentTarget(null);
      } else {
        const err = await res.json().catch(() => ({}));
        setSentError(err.error ?? 'Failed to mark as sent');
      }
    } finally {
      setSentLoading(false);
    }
  };

  return (
    <AdminLayout>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div>
            <h1 className="font-display text-3xl font-bold">Direct WhatsApp Queue</h1>
            <p className="text-muted-foreground text-sm mt-1">
              {items.length} pending Hasi Direct invite{items.length !== 1 ? 's' : ''} to send manually
            </p>
          </div>
          <Button variant="outline" onClick={fetchQueue} disabled={loading} size="sm">
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <MessageSquare className="h-4 w-4" />}
            <span className="ml-2">Refresh</span>
          </Button>
        </div>

        {/* Instructions callout */}
        <div className="rounded-lg bg-blue-50 border border-blue-200 px-4 py-3 text-sm text-blue-800">
          <strong>How to use:</strong> Copy each message below, open WhatsApp, send it to the provider's number, then click "Mark Sent" to remove it from the queue.
        </div>

        {/* List */}
        {loading ? (
          <div className="flex items-center justify-center py-16">
            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
          </div>
        ) : items.length === 0 ? (
          <div className="text-center py-16">
            <MessageSquare className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
            <p className="text-muted-foreground font-medium">Queue is empty</p>
            <p className="text-sm text-muted-foreground mt-1">All pending Hasi Direct invites have been sent.</p>
          </div>
        ) : (
          <div className="space-y-3">
            {items.map(item => (
              <Card key={item.id} className="px-5 py-4">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0 flex-1 space-y-3">
                    {/* Provider info */}
                    <div className="flex flex-wrap items-center gap-3">
                      <div className="h-8 w-8 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                        <span className="font-bold text-primary text-xs">
                          {(item.providerName ?? '?').charAt(0).toUpperCase()}
                        </span>
                      </div>
                      <div>
                        <div className="font-semibold text-sm flex items-center gap-2">
                          {item.providerName ?? 'Unknown provider'}
                          <AssignmentTypeBadge type={item.assignmentType} />
                        </div>
                        <div className="text-xs text-muted-foreground flex items-center gap-2 mt-0.5">
                          {item.providerWhatsapp && (
                            <a
                              href={`https://wa.me/${item.providerWhatsapp.replace(/\D/g, '')}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-green-700 hover:underline font-mono"
                            >
                              {item.providerWhatsapp}
                            </a>
                          )}
                          <span className="font-mono">{item.assignmentNumber}</span>
                          <span className="truncate max-w-48">{item.title}</span>
                        </div>
                      </div>
                    </div>

                    {/* Message */}
                    <div className="rounded-lg bg-muted/50 border px-4 py-3">
                      <div className="flex items-start justify-between gap-2 mb-2">
                        <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Message to send</span>
                        <CopyButton text={item.whatsappMessage} />
                      </div>
                      <p className="text-sm leading-relaxed whitespace-pre-wrap break-words">
                        {item.whatsappMessage}
                      </p>
                    </div>
                  </div>

                  {/* Action */}
                  <div className="flex-shrink-0 pt-1">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => { setSentTarget(item); setSentError(''); }}
                      className="gap-1.5 text-green-700 border-green-300 hover:bg-green-50"
                    >
                      <Send className="h-3.5 w-3.5" />
                      Mark Sent
                    </Button>
                  </div>
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>

      {/* Mark Sent confirm dialog */}
      <Dialog open={!!sentTarget} onOpenChange={open => { if (!open) setSentTarget(null); }}>
        <DialogContent className="max-w-sm">
          {sentTarget && (
            <>
              <DialogHeader>
                <DialogTitle>Mark invite as sent?</DialogTitle>
                <DialogDescription>
                  Confirm you've sent the WhatsApp message to <strong>{sentTarget.providerName ?? 'this provider'}</strong>
                  {sentTarget.providerWhatsapp ? ` (${sentTarget.providerWhatsapp})` : ''} for assignment <strong>{sentTarget.assignmentNumber}</strong>. The invite will be removed from the queue.
                </DialogDescription>
              </DialogHeader>
              {sentError && <p className="text-sm text-destructive">{sentError}</p>}
              <div className="flex gap-2 mt-2">
                <Button onClick={confirmMarkSent} disabled={sentLoading} className="gap-2">
                  {sentLoading && <Loader2 className="h-4 w-4 animate-spin" />}
                  <Check className="h-4 w-4" />
                  Yes, mark sent
                </Button>
                <Button variant="ghost" onClick={() => setSentTarget(null)} disabled={sentLoading}>Cancel</Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </AdminLayout>
  );
}

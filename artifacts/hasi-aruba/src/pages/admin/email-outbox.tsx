import { useState, useEffect, useCallback } from 'react';
import { AdminLayout } from '@/components/admin-layout';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { useAuth } from '@/contexts/auth-context';
import { Loader2, Mail } from 'lucide-react';

interface EmailEntry {
  id: string;
  to: string;
  subject: string;
  htmlBody: string;
  status: string;
  createdAt: string;
}

const STATUS_STYLES: Record<string, string> = {
  queued:  'bg-yellow-50 text-yellow-700 border-yellow-200',
  sent:    'bg-green-50 text-green-700 border-green-200',
  failed:  'bg-red-50 text-red-700 border-red-200',
  skipped: 'bg-gray-100 text-gray-500 border-gray-200',
};

function StatusBadge({ status }: { status: string }) {
  return (
    <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium border capitalize ${STATUS_STYLES[status] ?? 'bg-gray-100 text-gray-600 border-gray-200'}`}>
      {status}
    </span>
  );
}

const PAGE_SIZE = 50;

export default function AdminEmailOutboxPage() {
  const { token } = useAuth();
  const [all, setAll] = useState<EmailEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);

  // Preview dialog
  const [preview, setPreview] = useState<EmailEntry | null>(null);

  const fetchEmails = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/settings/email-outbox', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data: EmailEntry[] = await res.json();
        // API returns oldest-first; display newest-first
        setAll([...data].reverse());
      }
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => { fetchEmails(); }, [fetchEmails]);

  const totalPages = Math.max(1, Math.ceil(all.length / PAGE_SIZE));
  const slice = all.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return (
    <AdminLayout>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div>
            <h1 className="font-display text-3xl font-bold">Email Outbox</h1>
            <p className="text-muted-foreground text-sm mt-1">
              {all.length.toLocaleString()} total emails
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={fetchEmails} disabled={loading}>
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4" />}
            <span className="ml-2">Refresh</span>
          </Button>
        </div>

        {/* Table */}
        {loading ? (
          <div className="flex items-center justify-center py-16">
            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
          </div>
        ) : all.length === 0 ? (
          <div className="text-center py-16">
            <Mail className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
            <p className="text-muted-foreground font-medium">No emails in outbox yet</p>
            <p className="text-sm text-muted-foreground mt-1">System emails will appear here once the platform starts sending them.</p>
          </div>
        ) : (
          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/40">
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground whitespace-nowrap">Sent</th>
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">To</th>
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">Subject</th>
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {slice.map(email => (
                    <tr
                      key={email.id}
                      className="hover:bg-muted/20 transition-colors cursor-pointer"
                      onClick={() => setPreview(email)}
                    >
                      <td className="px-4 py-3 text-muted-foreground whitespace-nowrap text-xs">
                        {new Date(email.createdAt).toLocaleString()}
                      </td>
                      <td className="px-4 py-3 max-w-[200px]">
                        <span className="truncate block text-xs font-mono" title={email.to}>
                          {email.to}
                        </span>
                      </td>
                      <td className="px-4 py-3 max-w-[320px]">
                        <span className="truncate block" title={email.subject}>
                          {email.subject}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={email.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="flex items-center justify-between text-sm">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage(p => Math.max(1, p - 1))}
              disabled={page === 1}
            >
              Previous
            </Button>
            <span className="text-muted-foreground">Page {page} of {totalPages}</span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage(p => Math.min(totalPages, p + 1))}
              disabled={page === totalPages}
            >
              Next
            </Button>
          </div>
        )}
      </div>

      {/* Email preview dialog */}
      <Dialog open={!!preview} onOpenChange={open => { if (!open) setPreview(null); }}>
        <DialogContent className="max-w-2xl max-h-[85vh] flex flex-col">
          {preview && (
            <>
              <DialogHeader>
                <DialogTitle className="pr-8 break-words">{preview.subject}</DialogTitle>
                <DialogDescription className="space-y-0.5">
                  <span className="block">
                    <span className="font-medium">To:</span>{' '}
                    <span className="font-mono text-xs">{preview.to}</span>
                  </span>
                  <span className="block">
                    <span className="font-medium">Sent:</span>{' '}
                    {new Date(preview.createdAt).toLocaleString()}
                    {' · '}
                    <StatusBadge status={preview.status} />
                  </span>
                </DialogDescription>
              </DialogHeader>

              <div className="flex-1 min-h-0 mt-2 rounded-lg border overflow-hidden bg-white">
                <iframe
                  srcDoc={preview.htmlBody}
                  sandbox="allow-same-origin"
                  title="Email preview"
                  className="w-full h-full min-h-[400px]"
                  style={{ border: 'none' }}
                />
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </AdminLayout>
  );
}

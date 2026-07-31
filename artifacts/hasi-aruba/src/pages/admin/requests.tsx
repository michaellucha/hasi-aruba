import { useState, useCallback, useEffect } from 'react';
import { AdminLayout } from '@/components/admin-layout';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useAuth } from '@/contexts/auth-context';
import {
  Loader2, FileText, ChevronRight, AlertCircle, Clock,
  CheckCircle, Image as ImageIcon, X
} from 'lucide-react';

// ─── Types ────────────────────────────────────────────────────────────────────

interface MediaItem {
  url: string;
  mediaType: string;
  createdAt: string;
}

interface RequestSummary {
  id: string;
  requestNumber: string;
  status: string;
  fullName: string;
  email: string;
  whatsapp: string;
  categoryId: string;
  areaId: string;
  title: string;
  description: string;
  preferredDate: string | null;
  isUrgent: boolean;
  budgetAwg: number | null;
  createdAt: string;
}

interface RequestDetail extends RequestSummary {
  invites: unknown[];
  responses: unknown[];
  statusHistory: unknown[];
  media: MediaItem[];
}

// ─── Status config ─────────────────────────────────────────────────────────

const STATUS_META: Record<string, { label: string; color: string }> = {
  received:            { label: 'Received',            color: 'bg-blue-100 text-blue-800 border-blue-200' },
  under_review:        { label: 'Under Review',         color: 'bg-yellow-100 text-yellow-800 border-yellow-200' },
  needs_clarification: { label: 'Needs Clarification',  color: 'bg-orange-100 text-orange-800 border-orange-200' },
  providers_contacted: { label: 'Providers Contacted',  color: 'bg-purple-100 text-purple-800 border-purple-200' },
  responses_received:  { label: 'Responses Received',   color: 'bg-indigo-100 text-indigo-800 border-indigo-200' },
  options_available:   { label: 'Options Available',    color: 'bg-teal-100 text-teal-800 border-teal-200' },
  provider_selected:   { label: 'Provider Selected',    color: 'bg-green-100 text-green-800 border-green-200' },
  job_in_progress:     { label: 'In Progress',          color: 'bg-cyan-100 text-cyan-800 border-cyan-200' },
  completed:           { label: 'Completed',            color: 'bg-green-100 text-green-800 border-green-200' },
  cancelled:           { label: 'Cancelled',            color: 'bg-red-100 text-red-800 border-red-200' },
};

const FILTER_TABS = [
  { key: '', label: 'All' },
  { key: 'received', label: 'New' },
  { key: 'under_review', label: 'In Review' },
  { key: 'providers_contacted', label: 'Contacted' },
  { key: 'completed', label: 'Completed' },
];

function StatusBadge({ status }: { status: string }) {
  const meta = STATUS_META[status] ?? { label: status, color: 'bg-gray-100 text-gray-700 border-gray-200' };
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium border ${meta.color}`}>
      {meta.label}
    </span>
  );
}

// ─── Photo grid ────────────────────────────────────────────────────────────

function PhotoGrid({ media, token }: { media: MediaItem[]; token: string }) {
  const [lightbox, setLightbox] = useState<string | null>(null);
  const [errors, setErrors] = useState<Set<string>>(new Set());

  if (media.length === 0) return null;

  const buildSrc = (objectPath: string) => {
    // objectPath is like /objects/uuid; serve via authenticated API endpoint
    const encoded = objectPath.replace(/^\/objects\//, '');
    return `/api/storage/objects/${encoded}`;
  };

  const handleError = (url: string) => {
    setErrors(prev => new Set(prev).add(url));
  };

  return (
    <>
      <div>
        <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide mb-2">
          Photos ({media.length})
        </p>
        <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
          {media.map((item) => (
            <button
              key={item.url}
              onClick={() => setLightbox(item.url)}
              className="aspect-square rounded-lg overflow-hidden border bg-muted hover:opacity-90 transition-opacity focus:outline-none focus:ring-2 focus:ring-primary"
            >
              {errors.has(item.url) ? (
                <div className="w-full h-full flex flex-col items-center justify-center gap-1">
                  <ImageIcon className="h-6 w-6 text-muted-foreground" />
                  <span className="text-[10px] text-muted-foreground">Error</span>
                </div>
              ) : (
                <img
                  src={buildSrc(item.url)}
                  alt="Request photo"
                  className="w-full h-full object-cover"
                  onError={() => handleError(item.url)}
                  // Browsers don't send Authorization headers on <img> src;
                  // use a fetch-based approach for auth-gated images.
                  // For now, the API route uses cookie/bearer token from the
                  // request — admin panel attaches it via a hidden fetch below.
                />
              )}
            </button>
          ))}
        </div>
      </div>

      {/* Lightbox */}
      {lightbox && (
        <Dialog open onOpenChange={() => setLightbox(null)}>
          <DialogContent className="max-w-3xl p-0 overflow-hidden bg-black/95">
            <button
              onClick={() => setLightbox(null)}
              className="absolute top-3 right-3 z-10 bg-white/10 hover:bg-white/20 rounded-full p-1.5 text-white transition-colors"
            >
              <X className="h-5 w-5" />
            </button>
            <AuthenticatedImage
              objectPath={lightbox}
              token={token}
              className="max-h-[80vh] w-full object-contain"
            />
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

/**
 * Fetches an auth-gated image via XHR and renders it as a blob URL.
 * Required because <img src> cannot attach Authorization headers.
 */
function AuthenticatedImage({
  objectPath,
  token,
  className,
}: {
  objectPath: string;
  token: string;
  className?: string;
}) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let revoked = false;
    const encoded = objectPath.replace(/^\/objects\//, '');
    fetch(`/api/storage/objects/${encoded}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(r => {
        if (!r.ok) throw new Error('Failed');
        return r.blob();
      })
      .then(blob => {
        if (!revoked) setBlobUrl(URL.createObjectURL(blob));
      })
      .catch(() => { if (!revoked) setError(true); });

    return () => {
      revoked = true;
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [objectPath, token]);

  if (error) {
    return (
      <div className="flex items-center justify-center h-64 text-white">
        <AlertCircle className="h-8 w-8 mr-2" /> Failed to load image
      </div>
    );
  }

  if (!blobUrl) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="h-8 w-8 animate-spin text-white" />
      </div>
    );
  }

  return <img src={blobUrl} alt="Request photo" className={className} />;
}

// ─── Thumbnail component (uses fetch + blob URL for auth) ──────────────────

function AuthenticatedThumbnail({
  objectPath,
  token,
  onClick,
}: {
  objectPath: string;
  token: string;
  onClick: () => void;
}) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let revoked = false;
    const encoded = objectPath.replace(/^\/objects\//, '');
    fetch(`/api/storage/objects/${encoded}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(r => { if (!r.ok) throw new Error(); return r.blob(); })
      .then(blob => { if (!revoked) setBlobUrl(URL.createObjectURL(blob)); })
      .catch(() => { if (!revoked) setError(true); });
    return () => {
      revoked = true;
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [objectPath, token]);

  return (
    <button
      onClick={onClick}
      className="aspect-square rounded-lg overflow-hidden border bg-muted hover:opacity-90 transition-opacity focus:outline-none focus:ring-2 focus:ring-primary"
    >
      {error ? (
        <div className="w-full h-full flex items-center justify-center">
          <ImageIcon className="h-6 w-6 text-muted-foreground" />
        </div>
      ) : !blobUrl ? (
        <div className="w-full h-full flex items-center justify-center">
          <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
        </div>
      ) : (
        <img src={blobUrl} alt="Request photo" className="w-full h-full object-cover" />
      )}
    </button>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────

export default function AdminRequestsPage() {
  const { token } = useAuth();
  const [filter, setFilter] = useState('');
  const [requests, setRequests] = useState<RequestSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<RequestDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  const fetchRequests = useCallback(async () => {
    setLoading(true);
    try {
      const qs = filter ? `?status=${filter}` : '';
      const res = await fetch(`/api/admin/requests${qs}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = await res.json();
        setRequests(data.requests ?? []);
        setTotal(data.total ?? 0);
      }
    } finally {
      setLoading(false);
    }
  }, [filter, token]);

  useEffect(() => { fetchRequests(); }, [fetchRequests]);

  const openDetail = async (r: RequestSummary) => {
    setSelected(r as RequestDetail);
    setDetailLoading(true);
    try {
      const res = await fetch(`/api/admin/requests/${r.id}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) setSelected(await res.json());
    } finally {
      setDetailLoading(false);
    }
  };

  return (
    <AdminLayout>
      <div className="space-y-6">
        {/* Header */}
        <div>
          <h1 className="font-display text-3xl font-bold">Requests</h1>
          <p className="text-muted-foreground text-sm mt-1">{total} total</p>
        </div>

        {/* Filter tabs */}
        <div className="flex gap-1 border-b">
          {FILTER_TABS.map(tab => (
            <button
              key={tab.key}
              onClick={() => setFilter(tab.key)}
              className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
                filter === tab.key
                  ? 'border-primary text-primary'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* List */}
        {loading ? (
          <div className="flex items-center justify-center py-16">
            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
          </div>
        ) : requests.length === 0 ? (
          <div className="text-center py-16">
            <FileText className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
            <p className="text-muted-foreground font-medium">No requests found</p>
            <p className="text-sm text-muted-foreground mt-1">
              {filter ? 'Try a different status filter.' : 'Customer requests will appear here.'}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {requests.map(r => (
              <button key={r.id} onClick={() => openDetail(r)} className="w-full text-left">
                <Card className="hover:shadow-md transition-all hover:border-primary/30 cursor-pointer">
                  <CardContent className="py-4 px-5">
                    <div className="flex items-center justify-between gap-4">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 mb-0.5">
                            <span className="text-xs font-mono text-muted-foreground">{r.requestNumber}</span>
                            {r.isUrgent && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-red-100 text-red-700 border border-red-200">
                                <AlertCircle className="h-3 w-3" /> Urgent
                              </span>
                            )}
                          </div>
                          <p className="font-medium text-sm truncate">{r.title}</p>
                          <p className="text-xs text-muted-foreground truncate">{r.fullName} · {new Date(r.createdAt).toLocaleDateString()}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <StatusBadge status={r.status} />
                        <ChevronRight className="h-4 w-4 text-muted-foreground" />
                      </div>
                    </div>
                  </CardContent>
                </Card>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Detail dialog */}
      <Dialog open={!!selected} onOpenChange={() => setSelected(null)}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <span className="font-mono text-sm text-muted-foreground">{selected?.requestNumber}</span>
              {selected && <StatusBadge status={selected.status} />}
            </DialogTitle>
          </DialogHeader>

          {detailLoading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
            </div>
          ) : selected && (
            <div className="space-y-5 pt-1">
              {/* Request details */}
              <div className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
                <div>
                  <p className="text-xs text-muted-foreground mb-0.5">Customer</p>
                  <p className="font-medium">{selected.fullName}</p>
                  <p className="text-muted-foreground text-xs">{selected.email}</p>
                  <p className="text-muted-foreground text-xs">{selected.whatsapp}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground mb-0.5">Submitted</p>
                  <p>{new Date(selected.createdAt).toLocaleString()}</p>
                  {selected.isUrgent && (
                    <span className="inline-flex items-center gap-0.5 mt-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-red-100 text-red-700 border border-red-200">
                      <AlertCircle className="h-3 w-3" /> Urgent
                    </span>
                  )}
                </div>
                <div className="col-span-2">
                  <p className="text-xs text-muted-foreground mb-0.5">Title</p>
                  <p className="font-medium">{selected.title}</p>
                </div>
                <div className="col-span-2">
                  <p className="text-xs text-muted-foreground mb-0.5">Description</p>
                  <p className="whitespace-pre-wrap">{selected.description}</p>
                </div>
                {selected.budgetAwg && (
                  <div>
                    <p className="text-xs text-muted-foreground mb-0.5">Budget</p>
                    <p>AWG {selected.budgetAwg}</p>
                  </div>
                )}
                {selected.preferredDate && (
                  <div>
                    <p className="text-xs text-muted-foreground mb-0.5">Preferred Date</p>
                    <p>{selected.preferredDate}</p>
                  </div>
                )}
              </div>

              {/* Photo grid */}
              {selected.media && selected.media.length > 0 && (
                <div className="border-t pt-4">
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide mb-3">
                    Photos ({selected.media.length})
                  </p>
                  <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                    {selected.media.map(item => (
                      <AuthenticatedThumbnail
                        key={item.url}
                        objectPath={item.url}
                        token={token ?? ''}
                        onClick={() => setLightboxUrl(item.url)}
                      />
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Lightbox */}
      {lightboxUrl && (
        <Dialog open onOpenChange={() => setLightboxUrl(null)}>
          <DialogContent className="max-w-3xl p-0 overflow-hidden bg-black/95 border-0">
            <button
              onClick={() => setLightboxUrl(null)}
              className="absolute top-3 right-3 z-10 bg-white/10 hover:bg-white/20 rounded-full p-1.5 text-white transition-colors"
            >
              <X className="h-5 w-5" />
            </button>
            <AuthenticatedImage
              objectPath={lightboxUrl}
              token={token ?? ''}
              className="max-h-[85vh] w-full object-contain"
            />
          </DialogContent>
        </Dialog>
      )}
    </AdminLayout>
  );
}

import { useState, useEffect, useCallback } from 'react';
import { AdminLayout } from '@/components/admin-layout';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Card } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import { useAuth } from '@/contexts/auth-context';
import { Loader2, Star, EyeOff, Eye, CheckCircle, ShieldCheck } from 'lucide-react';

interface Review {
  id: string;
  jobId: string;
  providerId: string;
  overallRating: number;
  qualityRating: number | null;
  communicationRating: number | null;
  punctualityRating: number | null;
  priceAccuracyRating: number | null;
  reviewText: string | null;
  reviewerFirstName: string | null;
  allowFirstName: boolean;
  isVerified: boolean;
  isHidden: boolean;
  hiddenReason: string | null;
  hiddenBy: string | null;
  createdAt: string;
}

function StarRating({ value }: { value: number }) {
  return (
    <span className="flex items-center gap-0.5">
      {[1, 2, 3, 4, 5].map(i => (
        <Star
          key={i}
          className={`h-3.5 w-3.5 ${i <= Math.round(value) ? 'text-yellow-400 fill-yellow-400' : 'text-gray-200 fill-gray-200'}`}
        />
      ))}
      <span className="ml-1 text-xs text-muted-foreground">{value.toFixed(1)}</span>
    </span>
  );
}

const PAGE_SIZE = 20;

export default function AdminReviewsPage() {
  const { token } = useAuth();
  const [reviews, setReviews] = useState<Review[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);

  // Moderation dialog
  const [moderating, setModerating] = useState<Review | null>(null);
  const [hideReason, setHideReason] = useState('');
  const [modLoading, setModLoading] = useState(false);
  const [modError, setModError] = useState('');

  const fetchReviews = useCallback(async (p = page) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/reviews?page=${p}&limit=${PAGE_SIZE}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = await res.json();
        setReviews(data.reviews ?? []);
        setTotal(data.total ?? 0);
      }
    } finally {
      setLoading(false);
    }
  }, [token, page]);

  useEffect(() => { fetchReviews(page); }, [page]); // eslint-disable-line react-hooks/exhaustive-deps

  const openHide = (r: Review) => {
    setModerating(r);
    setHideReason('');
    setModError('');
  };

  const doModerate = async (action: 'hide' | 'restore') => {
    if (!moderating) return;
    setModLoading(true);
    setModError('');
    try {
      const res = await fetch(`/api/admin/reviews/${moderating.id}/moderate`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ action, reason: hideReason.trim() || undefined }),
      });
      if (res.ok) {
        const { isHidden } = await res.json();
        setReviews(prev => prev.map(r =>
          r.id === moderating.id ? { ...r, isHidden, hiddenReason: hideReason.trim() || null } : r
        ));
        setModerating(null);
      } else {
        const err = await res.json();
        setModError(err.error ?? 'Action failed');
      }
    } finally {
      setModLoading(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <AdminLayout>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex items-center justify-between">
          <div>
            <h1 className="font-display text-3xl font-bold">Reviews</h1>
            <p className="text-muted-foreground text-sm mt-1">{total} total reviews</p>
          </div>
        </div>

        {/* List */}
        {loading ? (
          <div className="flex items-center justify-center py-16">
            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
          </div>
        ) : reviews.length === 0 ? (
          <div className="text-center py-16">
            <Star className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
            <p className="text-muted-foreground font-medium">No reviews yet</p>
          </div>
        ) : (
          <div className="space-y-3">
            {reviews.map(r => (
              <Card
                key={r.id}
                className={`px-5 py-4 transition-opacity ${r.isHidden ? 'opacity-50 bg-muted/30' : ''}`}
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    {/* Rating row */}
                    <div className="flex flex-wrap items-center gap-3">
                      <StarRating value={r.overallRating} />
                      {r.isVerified && (
                        <span className="inline-flex items-center gap-1 text-xs text-green-700 bg-green-50 border border-green-200 px-2 py-0.5 rounded-full">
                          <ShieldCheck className="h-3 w-3" /> Verified
                        </span>
                      )}
                      {r.isHidden && (
                        <span className="inline-flex items-center gap-1 text-xs text-red-700 bg-red-50 border border-red-200 px-2 py-0.5 rounded-full">
                          <EyeOff className="h-3 w-3" /> Hidden
                        </span>
                      )}
                      <span className="text-xs text-muted-foreground">
                        {new Date(r.createdAt).toLocaleDateString()}
                      </span>
                    </div>

                    {/* Sub-ratings */}
                    {(r.qualityRating || r.communicationRating || r.punctualityRating || r.priceAccuracyRating) && (
                      <div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
                        {r.qualityRating != null && <span>Quality: {r.qualityRating.toFixed(1)}</span>}
                        {r.communicationRating != null && <span>Communication: {r.communicationRating.toFixed(1)}</span>}
                        {r.punctualityRating != null && <span>Punctuality: {r.punctualityRating.toFixed(1)}</span>}
                        {r.priceAccuracyRating != null && <span>Price accuracy: {r.priceAccuracyRating.toFixed(1)}</span>}
                      </div>
                    )}

                    {/* Review text */}
                    {r.reviewText && (
                      <p className="text-sm leading-relaxed line-clamp-3">{r.reviewText}</p>
                    )}

                    {/* Meta */}
                    <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
                      {r.allowFirstName && r.reviewerFirstName && (
                        <span>By {r.reviewerFirstName}</span>
                      )}
                      <span className="font-mono">Provider: {r.providerId.slice(0, 12)}…</span>
                      {r.isHidden && r.hiddenReason && (
                        <span className="text-red-600">Hidden: {r.hiddenReason}</span>
                      )}
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex-shrink-0">
                    {r.isHidden ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => { setModerating(r); setHideReason(''); setModError(''); }}
                        className="gap-1.5 text-green-700 border-green-300 hover:bg-green-50"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Restore
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => openHide(r)}
                        className="gap-1.5 text-red-700 border-red-300 hover:bg-red-50"
                      >
                        <EyeOff className="h-3.5 w-3.5" />
                        Hide
                      </Button>
                    )}
                  </div>
                </div>
              </Card>
            ))}
          </div>
        )}

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="flex items-center justify-between text-sm">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage(p => Math.max(1, p - 1))}
              disabled={page === 1 || loading}
            >
              Previous
            </Button>
            <span className="text-muted-foreground">Page {page} of {totalPages}</span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage(p => Math.min(totalPages, p + 1))}
              disabled={page === totalPages || loading}
            >
              Next
            </Button>
          </div>
        )}
      </div>

      {/* Moderation dialog */}
      <Dialog open={!!moderating} onOpenChange={open => { if (!open) setModerating(null); }}>
        <DialogContent className="max-w-md">
          {moderating && (
            <>
              <DialogHeader>
                <DialogTitle>
                  {moderating.isHidden ? 'Restore review?' : 'Hide review?'}
                </DialogTitle>
                <DialogDescription>
                  {moderating.isHidden
                    ? 'This review will become visible again on the provider\'s public profile.'
                    : 'Hidden reviews are not shown on the provider\'s public profile. You can restore them at any time.'}
                </DialogDescription>
              </DialogHeader>

              {!moderating.isHidden && (
                <div className="space-y-2 mt-2">
                  <Label>Reason (optional)</Label>
                  <Textarea
                    value={hideReason}
                    onChange={e => setHideReason(e.target.value)}
                    placeholder="e.g. violates community guidelines"
                    rows={3}
                    className="resize-none"
                  />
                </div>
              )}

              {modError && (
                <p className="text-sm text-destructive">{modError}</p>
              )}

              <div className="flex gap-2 mt-2">
                <Button
                  onClick={() => doModerate(moderating.isHidden ? 'restore' : 'hide')}
                  disabled={modLoading}
                  variant={moderating.isHidden ? 'default' : 'destructive'}
                  className="gap-2"
                >
                  {modLoading && <Loader2 className="h-4 w-4 animate-spin" />}
                  {moderating.isHidden ? (
                    <><CheckCircle className="h-4 w-4" /> Restore</>
                  ) : (
                    <><EyeOff className="h-4 w-4" /> Hide review</>
                  )}
                </Button>
                <Button variant="ghost" onClick={() => setModerating(null)} disabled={modLoading}>
                  Cancel
                </Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </AdminLayout>
  );
}

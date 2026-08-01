import { useState, useEffect } from 'react';
import { ProviderLayout } from '@/components/provider-layout';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { EmptyState } from '@/components/empty-state';
import { useAuth } from '@/contexts/auth-context';
import { useI18n } from '@/contexts/i18n-context';
import { useToast } from '@/hooks/use-toast';
import { Star, MessageSquare, Loader2, CheckCircle2 } from 'lucide-react';

// ─── Types ────────────────────────────────────────────────────────────────────

interface Review {
  id: string;
  overallRating: number;
  comment: string | null;
  reviewerName: string | null;
  createdAt: string;
  providerResponse: string | null;
  providerResponseAt: string | null;
  isHidden: boolean;
}

// ─── Star rating display ──────────────────────────────────────────────────────

function StarRating({ rating }: { rating: number }) {
  return (
    <div className="flex items-center gap-0.5">
      {[1, 2, 3, 4, 5].map(n => (
        <Star
          key={n}
          className={`h-3.5 w-3.5 ${n <= rating ? 'text-amber-400 fill-amber-400' : 'text-muted-foreground/30'}`}
        />
      ))}
    </div>
  );
}

// ─── Review card ──────────────────────────────────────────────────────────────

function ReviewCard({ review, onReply }: {
  review: Review;
  onReply: (id: string, text: string) => Promise<void>;
}) {
  const { t } = useI18n();
  const [showReply, setShowReply] = useState(false);
  const [replyText, setReplyText] = useState('');
  const [replying, setReplying] = useState(false);

  const handleSubmitReply = async () => {
    if (!replyText.trim()) return;
    setReplying(true);
    try {
      await onReply(review.id, replyText.trim());
      setShowReply(false);
      setReplyText('');
    } finally {
      setReplying(false);
    }
  };

  const initials = review.reviewerName
    ? review.reviewerName.split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2)
    : '?';

  return (
    <Card className="hover:shadow-sm transition-shadow">
      <CardContent className="p-5">
        {/* Header */}
        <div className="flex items-start gap-3 mb-3">
          <div className="h-9 w-9 rounded-xl bg-primary text-primary-foreground flex items-center justify-center font-semibold text-sm shrink-0">
            {initials}
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap mb-0.5">
              <span className="font-semibold text-sm">{review.reviewerName ?? t('reviews.anonymous')}</span>
              <StarRating rating={review.overallRating} />
            </div>
            <span className="text-xs text-muted-foreground">
              {new Date(review.createdAt).toLocaleDateString()}
            </span>
          </div>
        </div>

        {/* Comment */}
        {review.comment && (
          <p className="text-sm text-foreground/80 leading-relaxed mb-4">{review.comment}</p>
        )}

        {/* Existing reply */}
        {review.providerResponse && (
          <div className="mt-3 pl-4 border-l-2 border-secondary/30 bg-[#EAF9F7] rounded-r-lg p-3">
            <div className="flex items-center gap-1.5 mb-1">
              <CheckCircle2 className="h-3.5 w-3.5 text-secondary" />
              <span className="text-xs font-semibold text-secondary">{t('reviews.yourResponse')}</span>
              {review.providerResponseAt && (
                <span className="text-xs text-muted-foreground ml-1">
                  · {new Date(review.providerResponseAt).toLocaleDateString()}
                </span>
              )}
            </div>
            <p className="text-sm text-foreground/80">{review.providerResponse}</p>
          </div>
        )}

        {/* Reply action */}
        {!review.providerResponse && (
          <div className="mt-3">
            {showReply ? (
              <div className="space-y-2">
                <Textarea
                  rows={3}
                  placeholder={t('reviews.replyPlaceholder')}
                  value={replyText}
                  onChange={e => setReplyText(e.target.value)}
                  className="text-sm"
                />
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    className="h-7 text-xs"
                    onClick={handleSubmitReply}
                    disabled={replying || !replyText.trim()}
                  >
                    {replying ? <Loader2 className="h-3 w-3 animate-spin mr-1" /> : null}
                    {t('reviews.submitReply')}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 text-xs"
                    onClick={() => { setShowReply(false); setReplyText(''); }}
                  >
                    {t('common.cancel')}
                  </Button>
                </div>
              </div>
            ) : (
              <Button
                variant="ghost"
                size="sm"
                className="h-7 text-xs text-muted-foreground hover:text-secondary gap-1.5"
                onClick={() => setShowReply(true)}
              >
                <MessageSquare className="h-3 w-3" />{t('reviews.reply')}
              </Button>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// ─── Average rating summary ────────────────────────────────────────────────────

function RatingSummary({ reviews }: { reviews: Review[] }) {
  const { t } = useI18n();
  if (reviews.length === 0) return null;

  const avg = reviews.reduce((s, r) => s + r.overallRating, 0) / reviews.length;

  return (
    <Card className="border-secondary/20 bg-[#EAF9F7]">
      <CardContent className="p-5 flex items-center gap-5">
        <div className="text-center shrink-0">
          <div className="font-display text-4xl font-bold text-secondary">{avg.toFixed(1)}</div>
          <StarRating rating={Math.round(avg)} />
        </div>
        <div className="border-l border-secondary/20 pl-5">
          <p className="text-sm font-semibold text-secondary mb-0.5">
            {reviews.length} {reviews.length === 1 ? t('reviews.review') : t('reviews.reviews')}
          </p>
          <p className="text-xs text-muted-foreground">{t('reviews.summaryHint')}</p>
        </div>
      </CardContent>
    </Card>
  );
}

// ─── Main page ────────────────────────────────────────────────────────────────

export default function ProviderReviewsPage() {
  const { token } = useAuth();
  const { t } = useI18n();
  const { toast } = useToast();
  const [reviews, setReviews] = useState<Review[]>([]);
  const [loading, setLoading] = useState(true);

  const load = () => {
    if (!token) return;
    fetch('/api/provider/reviews', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => r.ok ? r.json() : [])
      .then((data: Review[]) => setReviews(data.filter(r => !r.isHidden)))
      .catch(() => {})
      .finally(() => setLoading(false));
  };

  useEffect(() => { load(); }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleReply = async (id: string, text: string) => {
    if (!token) return;
    const res = await fetch(`/api/provider/reviews/${id}/respond`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ response: text }),
    });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      toast({ title: (d as { error?: string }).error ?? t('common.error'), variant: 'destructive' });
      throw new Error('Failed');
    }
    toast({ title: t('reviews.replySent') });
    load();
  };

  return (
    <ProviderLayout>
      <div className="space-y-6">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold">{t('provider.reviews')}</h1>
          <p className="text-sm text-muted-foreground mt-1">{t('reviews.subtitle')}</p>
        </div>

        {loading ? (
          <div className="space-y-3">
            {[0, 1, 2].map(i => (
              <Card key={i} className="animate-pulse">
                <CardContent className="p-5">
                  <div className="flex gap-3 mb-3">
                    <div className="h-9 w-9 rounded-xl bg-muted shrink-0" />
                    <div className="flex-1">
                      <div className="h-3 bg-muted rounded w-32 mb-2" />
                      <div className="h-3 bg-muted rounded w-20" />
                    </div>
                  </div>
                  <div className="h-4 bg-muted rounded w-3/4 mb-1" />
                  <div className="h-4 bg-muted rounded w-1/2" />
                </CardContent>
              </Card>
            ))}
          </div>
        ) : reviews.length > 0 ? (
          <div className="space-y-4">
            <RatingSummary reviews={reviews} />
            {reviews.map(r => (
              <ReviewCard key={r.id} review={r} onReply={handleReply} />
            ))}
          </div>
        ) : (
          <EmptyState
            icon={Star}
            title={t('ds.empty.noReviews')}
            description={t('ds.empty.noReviewsDesc')}
          />
        )}
      </div>
    </ProviderLayout>
  );
}

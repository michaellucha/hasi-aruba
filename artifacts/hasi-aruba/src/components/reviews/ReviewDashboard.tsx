import { useState, useEffect, useCallback, useRef } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import {
  Star,
  Wrench,
  CheckCircle2,
  AlertCircle,
  MessageSquare,
  MessageCircle,
  Loader2,
} from 'lucide-react';

const API = import.meta.env.BASE_URL.replace(/\/$/, '');

export interface Review {
  id: string;
  propertyId: string;
  propertyName: string;
  rating: number;
  reviewDate: string;
  reviewText: string | null;
  source: string | null;
  responseText: string | null;
  maintenanceMentioned: boolean;
  suggestedCategoryId: string | null;
  handledAt: string | null;
  handledByRole: string | null;
}

export interface ReviewSummary {
  averageRating: number | null;
  total: number;
  new: number;
  lowRating: number;
  needsAttention: number;
  maintenanceMentioned: number;
  latestAt: string | null;
}

interface ReviewFilterOptions {
  properties: Array<{ id: string; name: string }>;
  sources: string[];
}

interface ReviewDashboardProps {
  apiBaseUrl: string;
  token: string | null;
  onCreateRequest: (review: Review) => void;
  propertyId?: string | null;
}

const FILTERS = [
  { value: 'needs_attention', label: 'Needs Attention' },
  { value: 'maintenance', label: 'Maintenance Mentioned' },
  { value: '3_or_lower', label: '3 Stars or Lower' },
  { value: '5', label: '5 Stars' },
  { value: '4', label: '4 Stars' },
  { value: 'all', label: 'All Reviews' },
];

const HANDLED_FILTERS = [
  { value: 'all', label: 'All handling states' },
  { value: 'unhandled', label: 'Unresolved only' },
  { value: 'handled', label: 'Handled only' },
];

function sourceLabel(source: string) {
  return source === '__missing__'
    ? 'Source not provided'
    : source.charAt(0).toUpperCase() + source.slice(1);
}

export function ReviewDashboard({ apiBaseUrl, token, onCreateRequest, propertyId }: ReviewDashboardProps) {
  const [filter, setFilter] = useState<string>('all');
  const [selectedPropertyId, setSelectedPropertyId] = useState(propertyId ?? '');
  const [source, setSource] = useState('');
  const [handled, setHandled] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [reviews, setReviews] = useState<Review[]>([]);
  const [summary, setSummary] = useState<ReviewSummary | null>(null);
  const [filterOptions, setFilterOptions] = useState<ReviewFilterOptions>({ properties: [], sources: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const latestRequestId = useRef(0);
  const { toast } = useToast();

  useEffect(() => {
    setSelectedPropertyId(propertyId ?? '');
  }, [propertyId]);

  const fetchReviews = useCallback(async (background = false) => {
    const requestId = ++latestRequestId.current;
    if (!token) {
      if (!background) setLoading(false);
      return;
    }
    if (!background) {
      setLoading(true);
      setError(null);
    }
    try {
      const url = new URL(`${API}${apiBaseUrl}`, window.location.origin);
      url.searchParams.set('filter', filter);
      if (selectedPropertyId) {
        url.searchParams.set('propertyId', selectedPropertyId);
      }
      if (source) url.searchParams.set('source', source);
      if (handled !== 'all') url.searchParams.set('handled', handled);
      if (dateFrom) url.searchParams.set('dateFrom', dateFrom);
      if (dateTo) url.searchParams.set('dateTo', dateTo);
      const res = await fetch(url.toString(), {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
      });
      if (!res.ok) throw new Error('Failed to load reviews');
      const data = await res.json() as {
        reviews: Review[];
        summary: ReviewSummary;
        filters?: ReviewFilterOptions;
      };
      if (requestId !== latestRequestId.current) return;
      setReviews(data.reviews || []);
      setSummary(data.summary || null);
      if (data.filters) {
        setFilterOptions({
          properties: Array.isArray(data.filters.properties) ? data.filters.properties : [],
          sources: Array.isArray(data.filters.sources) ? data.filters.sources : [],
        });
      }
    } catch (err: any) {
      if (!background && requestId === latestRequestId.current) {
        setError(err.message || 'An error occurred');
      }
    } finally {
      if (!background && requestId === latestRequestId.current) {
        setLoading(false);
      }
    }
  }, [apiBaseUrl, token, filter, selectedPropertyId, source, handled, dateFrom, dateTo]);

  useEffect(() => {
    void fetchReviews();
  }, [fetchReviews]);

  useEffect(() => {
    const refreshInBackground = () => {
      if (document.visibilityState === 'visible') {
        void fetchReviews(true);
      }
    };
    const intervalId = window.setInterval(refreshInBackground, 30_000);
    window.addEventListener('focus', refreshInBackground);
    document.addEventListener('visibilitychange', refreshInBackground);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', refreshInBackground);
      document.removeEventListener('visibilitychange', refreshInBackground);
    };
  }, [fetchReviews]);

  const markHandled = async (id: string) => {
    if (!token) return;
    try {
      const res = await fetch(`${API}${apiBaseUrl}/${id}/handled`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
      });
      if (!res.ok) throw new Error('Failed to update review');
      await res.json();
      await fetchReviews();
      
      toast({
        title: 'Review updated',
        description: 'The review has been marked as handled.',
      });
    } catch (err: any) {
      toast({
        variant: 'destructive',
        title: 'Update failed',
        description: err.message,
      });
    }
  };

  const renderStars = (rating: number) => {
    return Array.from({ length: 5 }).map((_, i) => (
      <Star
        key={i}
        className={`h-4 w-4 ${i < rating ? 'fill-amber-400 text-amber-400' : 'fill-muted text-muted-foreground opacity-30'}`}
      />
    ));
  };

  const resetFilters = () => {
    setFilter('all');
    setSelectedPropertyId(propertyId ?? '');
    setSource('');
    setHandled('all');
    setDateFrom('');
    setDateTo('');
  };

  const hasFilters = Boolean(
    filter !== 'all'
    || selectedPropertyId
    || source
    || handled !== 'all'
    || dateFrom
    || dateTo,
  );

  return (
    <div className="space-y-6">
      {/* Summary Section */}
      {summary && (
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
          <Card className="bg-background shadow-sm border-border">
            <CardContent className="p-4 flex flex-col items-center text-center">
              <span className="text-2xl font-bold font-display" style={{ color: '#062B4F' }}>
                {summary.averageRating ? summary.averageRating.toFixed(1) : '-'}
              </span>
              <span className="text-xs font-medium text-muted-foreground mt-1">Avg Rating</span>
            </CardContent>
          </Card>
          <Card className="bg-background shadow-sm border-border">
            <CardContent className="p-4 flex flex-col items-center text-center">
              <span className="text-2xl font-bold font-display" style={{ color: '#062B4F' }}>
                {summary.total}
              </span>
              <span className="text-xs font-medium text-muted-foreground mt-1">Total Reviews</span>
            </CardContent>
          </Card>
          <Card className="bg-amber-50/50 border-amber-200 dark:bg-amber-900/20 dark:border-amber-900 shadow-sm">
            <CardContent className="p-4 flex flex-col items-center text-center">
              <span className="text-2xl font-bold font-display text-amber-700 dark:text-amber-400">
                {summary.needsAttention}
              </span>
              <span className="text-xs font-medium text-amber-700 dark:text-amber-400 mt-1">Needs Attention</span>
            </CardContent>
          </Card>
          <Card className="bg-red-50/50 border-red-200 dark:bg-red-900/20 dark:border-red-900 shadow-sm">
            <CardContent className="p-4 flex flex-col items-center text-center">
              <span className="text-2xl font-bold font-display text-red-700 dark:text-red-400">
                {summary.maintenanceMentioned}
              </span>
              <span className="text-xs font-medium text-red-700 dark:text-red-400 mt-1">Maintenance Flagged</span>
            </CardContent>
          </Card>
          <Card className="bg-background shadow-sm border-border">
            <CardContent className="p-4 flex flex-col items-center text-center">
              <span className="text-2xl font-bold font-display" style={{ color: '#062B4F' }}>
                {summary.new}
              </span>
              <span className="text-xs font-medium text-muted-foreground mt-1">New This Week</span>
            </CardContent>
          </Card>
          <Card className="bg-background shadow-sm border-border">
            <CardContent className="p-4 flex flex-col items-center text-center">
              <span className="text-2xl font-bold font-display" style={{ color: '#062B4F' }}>
                {summary.lowRating}
              </span>
              <span className="text-xs font-medium text-muted-foreground mt-1">Low Rating</span>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Filters */}
      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-display font-semibold" style={{ color: '#062B4F' }}>
              Guest Reviews
            </h2>
            <p className="text-xs text-muted-foreground mt-1">
              Showing {reviews.length} review{reviews.length === 1 ? '' : 's'}
              {summary && summary.total !== reviews.length && ` of ${summary.total} matching review${summary.total === 1 ? '' : 's'}`}
            </p>
          </div>
          {hasFilters && (
            <Button type="button" variant="ghost" size="sm" className="self-start sm:self-auto" onClick={resetFilters}>
              Clear filters
            </Button>
          )}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 rounded-lg border bg-muted/20 p-3">
          <label className="text-xs font-medium text-muted-foreground">
            Property
            <select
              aria-label="Filter reviews by property"
              className="mt-1 h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm font-normal text-foreground shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              value={selectedPropertyId}
              onChange={e => setSelectedPropertyId(e.target.value)}
            >
              <option value="">All properties</option>
              {filterOptions.properties.map(property => (
                <option key={property.id} value={property.id}>{property.name}</option>
              ))}
            </select>
          </label>
          <label className="text-xs font-medium text-muted-foreground">
            Review source
            <select
              aria-label="Filter reviews by source"
              className="mt-1 h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm font-normal text-foreground shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              value={source}
              onChange={e => setSource(e.target.value)}
            >
              <option value="">All sources</option>
              {filterOptions.sources.map(item => (
                <option key={item} value={item}>{sourceLabel(item)}</option>
              ))}
            </select>
          </label>
          <label className="text-xs font-medium text-muted-foreground">
            Review category
            <select
              aria-label="Filter reviews by category"
              className="mt-1 h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm font-normal text-foreground shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              value={filter}
              onChange={e => setFilter(e.target.value)}
            >
              {FILTERS.map(f => (
                <option key={f.value} value={f.value}>{f.label}</option>
              ))}
            </select>
          </label>
          <label className="text-xs font-medium text-muted-foreground">
            Handling state
            <select
              aria-label="Filter reviews by handling state"
              className="mt-1 h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm font-normal text-foreground shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              value={handled}
              onChange={e => setHandled(e.target.value)}
            >
              {HANDLED_FILTERS.map(item => (
                <option key={item.value} value={item.value}>{item.label}</option>
              ))}
            </select>
          </label>
          <label className="text-xs font-medium text-muted-foreground">
            From date
            <input
              aria-label="Filter reviews from date"
              type="date"
              className="mt-1 h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm font-normal text-foreground shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              value={dateFrom}
              max={dateTo || undefined}
              onChange={e => setDateFrom(e.target.value)}
            />
          </label>
          <label className="text-xs font-medium text-muted-foreground">
            To date
            <input
              aria-label="Filter reviews to date"
              type="date"
              className="mt-1 h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm font-normal text-foreground shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              value={dateTo}
              min={dateFrom || undefined}
              onChange={e => setDateTo(e.target.value)}
            />
          </label>
        </div>
      </div>

      {/* Review List */}
      <div className="space-y-4">
        {loading ? (
          <div className="flex justify-center py-12">
            <Loader2 className="h-8 w-8 animate-spin" style={{ color: '#10A6A6' }} />
          </div>
        ) : error ? (
          <div className="text-center py-12 text-sm text-destructive">{error}</div>
        ) : reviews.length === 0 ? (
          <Card className="border-dashed shadow-none">
            <CardContent className="py-12 flex flex-col items-center text-center">
              <MessageSquare className="h-10 w-10 text-muted-foreground mb-4 opacity-50" />
              <p className="font-medium text-foreground">No reviews found</p>
              <p className="text-sm text-muted-foreground mt-1">
                {summary?.total === 0
                  ? 'Reviews will appear automatically after the next Hostfully sync.'
                  : 'Try selecting a different filter.'}
              </p>
            </CardContent>
          </Card>
        ) : (
          reviews.map(review => (
            <Card key={review.id} className={`overflow-hidden shadow-sm transition-shadow hover:shadow-md ${!review.handledAt && review.rating <= 3 ? 'border-amber-200 bg-amber-50/10 dark:border-amber-900/50 dark:bg-amber-900/10' : ''}`}>
              <CardContent className="p-0">
                <div className="p-5">
                  <div className="flex flex-wrap items-start justify-between gap-4 mb-4">
                    <div>
                      <h3 className="font-semibold text-base mb-1">{review.propertyName}</h3>
                      <div className="flex items-center gap-3 text-sm text-muted-foreground">
                        <span className="flex items-center gap-1 font-medium bg-secondary px-2 py-0.5 rounded-md text-foreground">
                          {renderStars(review.rating)}
                           <span className="ml-1 text-xs">{review.rating.toFixed(1)}</span>
                        </span>
                        <span>•</span>
                        <span>{new Date(review.reviewDate).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })}</span>
                        {review.source && (
                          <>
                            <span>•</span>
                            <span className="capitalize">{review.source}</span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      {review.handledAt ? (
                        <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-700 bg-emerald-50 dark:text-emerald-400 dark:bg-emerald-900/20 px-2.5 py-1 rounded-full border border-emerald-200 dark:border-emerald-900/50">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Handled
                        </div>
                      ) : (
                        <Button 
                          size="sm" 
                          variant="outline" 
                          className="h-8 text-xs font-medium"
                          onClick={() => markHandled(review.id)}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5 mr-1.5" />
                          Mark Handled
                        </Button>
                      )}
                    </div>
                  </div>

                  <div className="text-sm text-foreground/90 whitespace-pre-wrap leading-relaxed">
                    {review.reviewText || <span className="italic text-muted-foreground">No written review provided.</span>}
                  </div>

                  {review.responseText && (
                    <div className="mt-4 bg-muted/40 rounded-lg p-3.5 border border-border">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground mb-1.5 uppercase tracking-wider">
                        <MessageCircle className="h-3.5 w-3.5" />
                        Host Response
                      </div>
                      <div className="text-xs text-foreground/80 whitespace-pre-wrap">
                        {review.responseText}
                      </div>
                    </div>
                  )}
                </div>

                {/* Maintenance Banner */}
                {review.maintenanceMentioned && (
                  <div className="bg-red-50/80 dark:bg-red-900/20 border-t border-red-100 dark:border-red-900/50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-start sm:items-center gap-2 text-red-800 dark:text-red-400">
                      <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 sm:mt-0" />
                      <span className="text-sm font-medium">Maintenance issues were mentioned in this review.</span>
                    </div>
                    <Button
                      size="sm"
                      className="w-full sm:w-auto bg-red-600 hover:bg-red-700 text-white border-0"
                      onClick={() => onCreateRequest(review)}
                    >
                      <Wrench className="h-3.5 w-3.5 mr-2" />
                      Create Request
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>
          ))
        )}
      </div>
    </div>
  );
}

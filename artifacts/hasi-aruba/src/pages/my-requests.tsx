import { useState, useEffect } from 'react';
import { Link } from 'wouter';
import { useI18n } from '@/contexts/i18n-context';
import { useGetRequestStatus } from '@workspace/api-client-react';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Clock, ExternalLink, Loader2, AlertCircle, ClipboardList } from 'lucide-react';
import { format } from 'date-fns';
import { getSavedRequests, type SavedRequest } from '@/hooks/useRequestHistory';

// ── Single request card — fetches live status per token ──────────────────────
function RequestCard({ saved, lang, t }: { saved: SavedRequest; lang: string; t: (k: string) => string }) {
  const { data, isLoading, isError } = useGetRequestStatus(saved.statusToken);

  if (isLoading) {
    return (
      <Card>
        <CardContent className="p-5 flex items-center gap-3 text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin shrink-0" />
          <span className="text-sm">{t('common.loading')}</span>
        </CardContent>
      </Card>
    );
  }

  if (isError || !data) {
    return (
      <Card className="border-dashed">
        <CardContent className="p-5 flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-3 text-muted-foreground">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <div>
              <div className="font-mono text-sm font-semibold text-foreground">{saved.requestNumber}</div>
              <div className="text-xs mt-0.5">{t('myRequests.expired')}</div>
            </div>
          </div>
          <Badge variant="secondary" className="text-xs">{t('myRequests.expired')}</Badge>
        </CardContent>
      </Card>
    );
  }

  const statusLabel = lang === 'es' && data.statusLabelEs ? data.statusLabelEs : data.statusLabel;

  return (
    <Card>
      <CardContent className="p-5 flex items-center justify-between gap-4 flex-wrap">
        <div className="min-w-0">
          <div className="font-mono text-base font-semibold">{saved.requestNumber}</div>
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground mt-1">
            <Clock className="h-3 w-3 shrink-0" />
            <span>
              {t('myRequests.submitted')}{' '}
              {format(new Date(saved.submittedAt), 'MMM d, yyyy')}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-3 flex-shrink-0">
          <Badge variant="outline" className="text-xs whitespace-nowrap">{statusLabel}</Badge>
          <Link href={`/status/${saved.statusToken}`}>
            <Button size="sm" className="gap-1.5 whitespace-nowrap">
              <ExternalLink className="h-3.5 w-3.5" />
              {t('myRequests.trackStatus')}
            </Button>
          </Link>
        </div>
      </CardContent>
    </Card>
  );
}

// ── Page ─────────────────────────────────────────────────────────────────────
export default function MyRequestsPage() {
  const { t, lang } = useI18n();
  const [saved, setSaved] = useState<SavedRequest[]>([]);

  useEffect(() => {
    setSaved(getSavedRequests());
  }, []);

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Header />
      <main className="flex-1 py-10 sm:py-16">
        <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-2xl">
          <div className="mb-8">
            <h1 className="font-display text-3xl sm:text-4xl font-bold mb-2">
              {t('myRequests.title')}
            </h1>
            <p className="text-muted-foreground text-sm">{t('myRequests.subtitle')}</p>
          </div>

          {saved.length === 0 ? (
            <Card>
              <CardContent className="p-12 text-center">
                <ClipboardList className="h-10 w-10 text-muted-foreground/40 mx-auto mb-4" />
                <p className="font-medium mb-1">{t('myRequests.empty')}</p>
                <p className="text-sm text-muted-foreground mb-6">{t('myRequests.emptyHint')}</p>
                <div className="flex flex-col sm:flex-row gap-3 justify-center">
                  <Link href="/request">
                    <Button>{t('cta.requestService')}</Button>
                  </Link>
                  <Link href="/find-request">
                    <Button variant="outline">{t('lostLink')}</Button>
                  </Link>
                </div>
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-3">
              {saved.map((req) => (
                <RequestCard key={req.requestNumber} saved={req} lang={lang} t={t} />
              ))}

              <div className="pt-4 text-center">
                <Link href="/find-request">
                  <Button variant="ghost" size="sm" className="text-muted-foreground text-xs gap-1">
                    {t('lostLink')}
                  </Button>
                </Link>
              </div>
            </div>
          )}
        </div>
      </main>
      <Footer />
    </div>
  );
}

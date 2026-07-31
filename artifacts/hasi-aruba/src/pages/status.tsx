import { useParams } from 'wouter';
import { useI18n } from '@/contexts/i18n-context';
import { useGetRequestStatus } from '@workspace/api-client-react';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { CheckCircle2, Circle, Clock, MessageCircle } from 'lucide-react';
import { format } from 'date-fns';

export default function StatusPage() {
  const { token } = useParams<{ token: string }>();
  const { t, lang } = useI18n();
  const { data: status, isLoading, isError } = useGetRequestStatus(token!);

  if (isLoading) {
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <Header />
        <main className="flex-1 flex items-center justify-center">
          <p className="text-muted-foreground">{t('common.loading')}</p>
        </main>
        <Footer />
      </div>
    );
  }

  if (isError || !status) {
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <Header />
        <main className="flex-1 flex items-center justify-center">
          <Card>
            <CardContent className="p-12 text-center">
              <p className="text-muted-foreground">{t('common.error')}</p>
            </CardContent>
          </Card>
        </main>
        <Footer />
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Header />
      <main className="flex-1 py-12 sm:py-20">
        <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-4xl">
          <div className="mb-8">
            <div className="flex items-center justify-between mb-4">
              <h1 className="font-display text-3xl sm:text-4xl font-bold">
                Request {status.requestNumber}
              </h1>
              {status.hasiWhatsapp && (
                <Button variant="outline" size="sm" className="gap-2">
                  <MessageCircle className="h-4 w-4" />
                  Contact Us
                </Button>
              )}
            </div>
            {status.title && <p className="text-lg text-muted-foreground">{status.title}</p>}
          </div>

          <div className="grid md:grid-cols-3 gap-6 mb-8">
            <Card>
              <CardContent className="p-6">
                <div className="text-sm text-muted-foreground mb-1">Status</div>
                <div className="font-semibold">
                  {lang === 'es' && status.statusLabelEs ? status.statusLabelEs : status.statusLabel}
                </div>
              </CardContent>
            </Card>
            {status.categoryName && (
              <Card>
                <CardContent className="p-6">
                  <div className="text-sm text-muted-foreground mb-1">Category</div>
                  <div className="font-semibold">{status.categoryName}</div>
                </CardContent>
              </Card>
            )}
            {status.areaName && (
              <Card>
                <CardContent className="p-6">
                  <div className="text-sm text-muted-foreground mb-1">Area</div>
                  <div className="font-semibold">{status.areaName}</div>
                </CardContent>
              </Card>
            )}
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Timeline</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-6">
                {status.statusHistory?.map((entry, index) => {
                  const isLast = index === (status.statusHistory?.length || 0) - 1;
                  return (
                    <div key={index} className="flex gap-4">
                      <div className="flex flex-col items-center">
                        {isLast ? (
                          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-secondary">
                            <CheckCircle2 className="h-5 w-5 text-secondary-foreground" />
                          </div>
                        ) : (
                          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-muted">
                            <Circle className="h-5 w-5 text-muted-foreground" />
                          </div>
                        )}
                        {index < (status.statusHistory?.length || 0) - 1 && (
                          <div className="w-px flex-1 bg-border mt-2" />
                        )}
                      </div>
                      <div className="flex-1 pb-6">
                        <div className="font-semibold mb-1">{entry.statusLabel}</div>
                        <div className="text-sm text-muted-foreground flex items-center gap-2">
                          <Clock className="h-3.5 w-3.5" />
                          {format(new Date(entry.createdAt), 'MMM d, yyyy h:mm a')}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        </div>
      </main>
      <Footer />
    </div>
  );
}

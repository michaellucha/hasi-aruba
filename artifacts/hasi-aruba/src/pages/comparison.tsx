import { useParams, Link } from 'wouter';
import { useI18n } from '@/contexts/i18n-context';
import { useGetComparisonPage, useSelectProvider } from '@workspace/api-client-react';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { VerificationBadges } from '@/components/verification-badges';
import { Avatar, AvatarImage, AvatarFallback } from '@/components/ui/avatar';
import { Star, ExternalLink, CheckCircle2, X, Shield } from 'lucide-react';

export default function ComparisonPage() {
  const { token } = useParams<{ token: string }>();
  const { t } = useI18n();
  const { data: comparison, isLoading } = useGetComparisonPage(token!);
  const selectProvider = useSelectProvider();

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

  if (!comparison?.isPublished || !comparison.options || comparison.options.length === 0) {
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <Header />
        <main className="flex-1 flex items-center justify-center">
          <Card>
            <CardContent className="p-12 text-center">
              <p className="text-muted-foreground">No options available yet</p>
            </CardContent>
          </Card>
        </main>
        <Footer />
      </div>
    );
  }

  const handleSelectProvider = (responseId: string) => {
    selectProvider.mutate(
      { token: token!, data: { responseId } },
      {
        onSuccess: () => {
          window.location.reload();
        },
      }
    );
  };

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Header />
      <main className="flex-1 py-12 sm:py-20">
        <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-6xl">
          <div className="mb-8">
            <h1 className="font-display text-3xl sm:text-4xl font-bold mb-4">{t('comparison.title')}</h1>
            <p className="text-lg text-muted-foreground">
              Request {comparison.requestNumber}
              {comparison.title && ` — ${comparison.title}`}
            </p>
          </div>

          {comparison.selectedProviderId && comparison.selectedProvider && (
            <Card className="border-2 border-secondary mb-8">
              <CardContent className="p-6">
                <div className="flex items-center gap-3">
                  <CheckCircle2 className="h-6 w-6 text-secondary flex-shrink-0" />
                  <div>
                    <div className="font-semibold">Provider Selected</div>
                    <div className="text-sm text-muted-foreground">
                      {comparison.selectedProvider.providerName} will contact you shortly.
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}

          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
            {comparison.options.map((option) => {
              const initials = option.providerName
                .split(' ')
                .map((n) => n[0])
                .join('')
                .toUpperCase()
                .slice(0, 2);

              return (
                <Card
                  key={option.responseId}
                  className={
                    option.providerId === comparison.selectedProviderId
                      ? 'border-2 border-secondary'
                      : ''
                  }
                >
                  <CardHeader>
                    <div className="flex items-start gap-4 mb-4">
                      <Avatar className="h-16 w-16">
                        {option.providerLogoUrl && <AvatarImage src={option.providerLogoUrl} />}
                        <AvatarFallback className="bg-primary text-primary-foreground font-semibold">
                          {initials}
                        </AvatarFallback>
                      </Avatar>
                      <div className="flex-1">
                        <CardTitle className="mb-2">{option.providerName}</CardTitle>
                        <div className="flex items-center gap-2 text-sm mb-2">
                          {option.averageRating ? (
                            <>
                              <Star className="h-4 w-4 fill-accent text-accent" />
                              <span className="font-semibold">{option.averageRating.toFixed(1)}</span>
                              <span className="text-muted-foreground">
                                ({option.reviewCount} {t('comparison.reviews')})
                              </span>
                            </>
                          ) : option.isNewProvider ? (
                            <span className="text-muted-foreground">{t('comparison.newProvider')}</span>
                          ) : null}
                        </div>
                        <VerificationBadges badges={option.badges} size="sm" />
                      </div>
                    </div>
                  </CardHeader>

                  <CardContent className="space-y-4">
                    {option.totalClientPrice ? (
                      <div>
                        <div className="text-sm text-muted-foreground mb-1">Price</div>
                        <div className="font-display text-2xl font-bold">
                          AWG {option.totalClientPrice.toFixed(2)}
                        </div>
                      </div>
                    ) : option.inspectionType ? (
                      <div className="flex items-start gap-2 p-3 bg-muted rounded-lg">
                        <Shield className="h-5 w-5 text-muted-foreground flex-shrink-0 mt-0.5" />
                        <div>
                          <div className="font-semibold text-sm mb-1">
                            {t('comparison.inspectionRequired')}
                          </div>
                          <div className="text-sm text-muted-foreground">{option.inspectionType}</div>
                          {option.inspectionFee && (
                            <div className="text-sm mt-1">Fee: AWG {option.inspectionFee.toFixed(2)}</div>
                          )}
                        </div>
                      </div>
                    ) : null}

                    {option.whatsIncluded && (
                      <div>
                        <div className="text-sm font-semibold mb-2 flex items-center gap-2">
                          <CheckCircle2 className="h-4 w-4 text-secondary" />
                          {t('comparison.whatsIncluded')}
                        </div>
                        <p className="text-sm text-muted-foreground">{option.whatsIncluded}</p>
                      </div>
                    )}

                    {option.whatsExcluded && (
                      <div>
                        <div className="text-sm font-semibold mb-2 flex items-center gap-2">
                          <X className="h-4 w-4 text-muted-foreground" />
                          {t('comparison.whatsExcluded')}
                        </div>
                        <p className="text-sm text-muted-foreground">{option.whatsExcluded}</p>
                      </div>
                    )}

                    {option.warrantyInfo && (
                      <div>
                        <div className="text-sm font-semibold mb-2">{t('comparison.warranty')}</div>
                        <p className="text-sm text-muted-foreground">{option.warrantyInfo}</p>
                      </div>
                    )}

                    {option.earliestAvailability && (
                      <div>
                        <div className="text-sm font-semibold mb-1">{t('comparison.availability')}</div>
                        <p className="text-sm text-muted-foreground">{option.earliestAvailability}</p>
                      </div>
                    )}

                    <div className="pt-4 space-y-2">
                      {option.providerProfileUrl && (
                        <Link href={option.providerProfileUrl}>
                          <Button variant="outline" size="sm" className="w-full gap-2">
                            {t('comparison.viewProfile')}
                            <ExternalLink className="h-4 w-4" />
                          </Button>
                        </Link>
                      )}

                      {!comparison.selectedProviderId && (
                        <Button
                          onClick={() => handleSelectProvider(option.responseId)}
                          disabled={selectProvider.isPending}
                          className="w-full"
                        >
                          {t('comparison.selectProvider')}
                        </Button>
                      )}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}

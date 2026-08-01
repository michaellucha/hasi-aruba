import { useParams, Link } from 'wouter';
import { useI18n } from '@/contexts/i18n-context';
import { useGetComparisonPage, useSelectProvider } from '@workspace/api-client-react';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { VerificationBadges } from '@/components/verification-badges';
import { Avatar, AvatarImage, AvatarFallback } from '@/components/ui/avatar';
import { Star, CheckCircle2, X, Shield, AlertTriangle, Clock, CreditCard, MessageSquare } from 'lucide-react';

interface LineItem {
  type: 'labour' | 'materials' | 'additional' | 'discount';
  description: string;
  qty: number;
  unitPrice: number;
  amountAwg: number;
}

interface ComparisonOption {
  responseId: string;
  providerId: string;
  providerName: string;
  providerLogoUrl?: string | null;
  badges: Record<string, boolean | null | undefined>;
  isNewProvider: boolean;
  averageRating: number | null;
  reviewCount: number;
  completedJobs: number;
  responseType: string;
  quoteTitle?: string | null;
  lineItems?: LineItem[];
  totalClientPrice?: number | null;
  inspectionType?: string | null;
  inspectionFee?: number | null;
  inspectionNotes?: string | null;
  whatsIncluded?: string | null;
  whatsExcluded?: string | null;
  warrantyInfo?: string | null;
  earliestAvailability?: string | null;
  estimatedDuration?: string | null;
  paymentTerms?: string | null;
  depositRequired?: number | null;
  quoteExpiresAt?: string | null;
  providerNotes?: string | null;
}

function LineItemsTable({ items, total, t }: { items: LineItem[]; total: number; t: (key: string) => string }) {
  if (!items || items.length === 0) return null;
  return (
    <div>
      <p className="text-sm font-semibold mb-2">{t('comparison.lineItems')}</p>
      <div className="border rounded-lg overflow-hidden text-sm">
        {items.map((item, i) => (
          <div
            key={i}
            className={`flex items-start justify-between gap-2 px-3 py-2 ${
              i < items.length - 1 ? 'border-b' : ''
            } ${item.type === 'discount' ? 'bg-green-50 text-green-800' : ''}`}
          >
            <div className="flex-1 min-w-0">
              <span className="font-medium">{item.description}</span>
              {item.qty !== 1 && (
                <span className="text-muted-foreground ml-1 text-xs">× {item.qty}</span>
              )}
            </div>
            <span className={`font-mono shrink-0 ${item.type === 'discount' ? 'text-green-700' : ''}`}>
              {item.amountAwg < 0 ? '−' : ''}AWG {Math.abs(item.amountAwg).toFixed(2)}
            </span>
          </div>
        ))}
        <div className="flex items-center justify-between px-3 py-2 bg-muted font-semibold">
          <span>{t('comparison.total')}</span>
          <span className="font-display text-lg">AWG {total.toFixed(2)}</span>
        </div>
      </div>
    </div>
  );
}

export default function ComparisonPage() {
  const { token } = useParams<{ token: string }>();
  const { t } = useI18n();
  const { data: comparison, isLoading, isError } = useGetComparisonPage(token!);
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

  // 404 / invalid token — show a clear error, not the "preparing" state
  if (isError) {
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <Header />
        <main className="flex-1 flex items-center justify-center px-4">
          <Card className="max-w-md w-full">
            <CardContent className="p-12 text-center">
              <p className="font-semibold text-lg mb-2">{t('status.invalid')}</p>
              <p className="text-sm text-muted-foreground">{t('status.invalidHint')}</p>
            </CardContent>
          </Card>
        </main>
        <Footer />
      </div>
    );
  }

  if (!comparison?.isPublished || !comparison.options || comparison.options.length === 0) {
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <Header />
        <main className="flex-1 flex items-center justify-center px-4">
          <Card className="max-w-md w-full">
            <CardContent className="p-12 text-center">
              <Clock className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
              <p className="font-semibold text-lg mb-2">{t('comparison.notReady')}</p>
              {comparison?.requestNumber && (
                <p className="text-sm text-muted-foreground">
                  Request {comparison.requestNumber}
                </p>
              )}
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
      { onSuccess: () => { window.location.reload(); } }
    );
  };

  const options = comparison.options as ComparisonOption[];

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Header />
      <main className="flex-1 py-12 sm:py-20">
        <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-6xl">

          {/* Page header */}
          <div className="mb-8">
            <h1 className="font-display text-3xl sm:text-4xl font-bold mb-2">{t('comparison.title')}</h1>
            <p className="text-muted-foreground mb-1">
              Request {comparison.requestNumber}
              {comparison.title && ` — ${comparison.title}`}
            </p>
            {!comparison.selectedProviderId && (
              <p className="text-base text-muted-foreground">{t('comparison.subtitle')}</p>
            )}
          </div>

          {/* Selected banner */}
          {comparison.selectedProviderId && comparison.selectedProvider && (
            <Card className="border-2 border-secondary mb-8 bg-secondary/5">
              <CardContent className="p-6">
                <div className="flex items-start gap-3">
                  <CheckCircle2 className="h-6 w-6 text-secondary flex-shrink-0 mt-0.5" />
                  <div>
                    <div className="font-semibold text-lg">
                      {t('comparison.selected')} {comparison.selectedProvider.providerName}
                    </div>
                    <div className="text-muted-foreground mt-1">
                      {t('comparison.selectedContact')}
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}

          {/* Options grid — mobile: stacked; tablet+: 2-3 columns */}
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
            {options.map((option) => {
              const initials = option.providerName
                .split(' ')
                .map((n) => n[0])
                .join('')
                .toUpperCase()
                .slice(0, 2);
              const isSelected = option.providerId === comparison.selectedProviderId;
              const hasQuote = option.responseType === 'quote' || (option.totalClientPrice != null && option.totalClientPrice > 0);
              const hasInspection = option.responseType === 'inspection' || !!option.inspectionType;

              return (
                <Card
                  key={option.responseId}
                  className={`flex flex-col ${isSelected ? 'border-2 border-secondary ring-1 ring-secondary/20' : ''}`}
                >
                  <CardHeader className="pb-3">
                    {/* Provider header row */}
                    <div className="flex items-start gap-4 mb-3">
                      <Avatar className="h-14 w-14 shrink-0">
                        {option.providerLogoUrl && <AvatarImage src={option.providerLogoUrl} />}
                        <AvatarFallback className="bg-primary text-primary-foreground font-semibold text-lg">
                          {initials}
                        </AvatarFallback>
                      </Avatar>
                      <div className="flex-1 min-w-0">
                        <CardTitle className="text-base mb-1 leading-tight">{option.providerName}</CardTitle>
                        {/* Rating */}
                        <div className="flex items-center gap-1.5 text-sm mb-1">
                          {option.averageRating ? (
                            <>
                              <Star className="h-3.5 w-3.5 fill-accent text-accent" />
                              <span className="font-semibold">{option.averageRating.toFixed(1)}</span>
                              <span className="text-muted-foreground text-xs">
                                ({option.reviewCount} {t('comparison.reviews')})
                              </span>
                            </>
                          ) : option.isNewProvider ? (
                            <span className="text-muted-foreground text-xs">{t('comparison.newProvider')}</span>
                          ) : null}
                        </div>
                        {option.completedJobs > 0 && (
                          <p className="text-xs text-muted-foreground">{option.completedJobs} {t('comparison.completedJobs')}</p>
                        )}
                        <div className="mt-1">
                          <VerificationBadges badges={option.badges} size="sm" />
                        </div>
                      </div>
                    </div>

                    {/* Quote title */}
                    {option.quoteTitle && (
                      <p className="font-semibold text-sm">{option.quoteTitle}</p>
                    )}
                  </CardHeader>

                  <CardContent className="flex-1 space-y-4">
                    {/* Inspection banner */}
                    {hasInspection && (
                      <div className="flex items-start gap-2 p-3 bg-amber-50 border border-amber-200 rounded-lg text-amber-800">
                        <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0 text-amber-600" />
                        <div className="text-sm">
                          <div className="font-semibold mb-0.5">{t('comparison.inspectionRequired')}</div>
                          <div className="text-xs">{t('comparison.inspectionBanner')}</div>
                          {option.inspectionType && option.inspectionType !== 'free' && option.inspectionFee && (
                            <div className="mt-1 font-medium">Fee: AWG {option.inspectionFee.toFixed(2)}</div>
                          )}
                          {option.inspectionType === 'free' && (
                            <div className="mt-1 text-green-700 font-medium">Free inspection</div>
                          )}
                          {option.inspectionType === 'deducted' && (
                            <div className="mt-1 text-xs">Fee deducted from final price if you proceed.</div>
                          )}
                          {option.inspectionNotes && (
                            <div className="mt-1 text-xs">Notes: {option.inspectionNotes}</div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Price + line items */}
                    {hasQuote && option.totalClientPrice != null && (
                      <>
                        <div>
                          <div className="text-xs text-muted-foreground mb-0.5">{t('comparison.total')}</div>
                          <div className="font-display text-3xl font-bold">
                            AWG {option.totalClientPrice.toFixed(2)}
                          </div>
                        </div>
                        {option.lineItems && option.lineItems.length > 0 && (
                          <LineItemsTable items={option.lineItems} total={option.totalClientPrice} t={t} />
                        )}
                      </>
                    )}

                    {/* Included / excluded */}
                    {option.whatsIncluded && (
                      <div>
                        <div className="text-sm font-semibold mb-1.5 flex items-center gap-1.5">
                          <CheckCircle2 className="h-4 w-4 text-secondary" />
                          {t('comparison.whatsIncluded')}
                        </div>
                        <p className="text-sm text-muted-foreground">{option.whatsIncluded}</p>
                      </div>
                    )}

                    {option.whatsExcluded && (
                      <div>
                        <div className="text-sm font-semibold mb-1.5 flex items-center gap-1.5">
                          <X className="h-4 w-4 text-muted-foreground" />
                          {t('comparison.whatsExcluded')}
                        </div>
                        <p className="text-sm text-muted-foreground">{option.whatsExcluded}</p>
                      </div>
                    )}

                    {/* Warranty */}
                    {option.warrantyInfo && (
                      <div>
                        <div className="text-sm font-semibold mb-1">{t('comparison.warranty')}</div>
                        <p className="text-sm text-muted-foreground">{option.warrantyInfo}</p>
                      </div>
                    )}

                    {/* Availability */}
                    {option.earliestAvailability && (
                      <div className="flex items-start gap-2">
                        <Clock className="h-4 w-4 mt-0.5 text-muted-foreground shrink-0" />
                        <div>
                          <div className="text-xs font-semibold mb-0.5">{t('comparison.availability')}</div>
                          <p className="text-sm text-muted-foreground">{option.earliestAvailability}</p>
                        </div>
                      </div>
                    )}

                    {/* Duration */}
                    {option.estimatedDuration && (
                      <div>
                        <div className="text-xs font-semibold mb-0.5">{t('comparison.duration')}</div>
                        <p className="text-sm text-muted-foreground">{option.estimatedDuration}</p>
                      </div>
                    )}

                    {/* Payment terms */}
                    {option.paymentTerms && (
                      <div className="flex items-start gap-2">
                        <CreditCard className="h-4 w-4 mt-0.5 text-muted-foreground shrink-0" />
                        <div>
                          <div className="text-xs font-semibold mb-0.5">{t('comparison.paymentTerms')}</div>
                          <p className="text-sm text-muted-foreground">{option.paymentTerms}</p>
                          {option.depositRequired != null && option.depositRequired > 0 && (
                            <p className="text-sm mt-0.5">{t('comparison.deposit')}: AWG {option.depositRequired.toFixed(2)}</p>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Provider notes */}
                    {option.providerNotes && (
                      <div className="p-3 bg-muted rounded-lg">
                        <div className="flex items-center gap-1.5 text-xs font-semibold mb-1">
                          <MessageSquare className="h-3.5 w-3.5" />
                          {t('comparison.providerNotes')}
                        </div>
                        <p className="text-sm text-muted-foreground italic">"{option.providerNotes}"</p>
                      </div>
                    )}

                    {/* Quote expiry */}
                    {option.quoteExpiresAt && (
                      <p className="text-xs text-muted-foreground">
                        {t('comparison.quoteExpires')}: {new Date(option.quoteExpiresAt).toLocaleDateString()}
                      </p>
                    )}

                    {/* CTA */}
                    <div className="pt-2">
                      {!comparison.selectedProviderId && (
                        <Button
                          onClick={() => handleSelectProvider(option.responseId)}
                          disabled={selectProvider.isPending}
                          className="w-full"
                          size="lg"
                        >
                          {selectProvider.isPending ? t('comparison.selecting') : t('comparison.selectProvider')}
                        </Button>
                      )}
                      {isSelected && (
                        <div className="flex items-center justify-center gap-2 text-secondary font-semibold py-2">
                          <CheckCircle2 className="h-5 w-5" />
                          {t('comparison.selected')}
                        </div>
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

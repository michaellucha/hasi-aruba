import { useParams } from 'wouter';
import { useI18n } from '@/contexts/i18n-context';
import { useGetProvider, useListProviderReviews } from '@workspace/api-client-react';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Avatar, AvatarImage, AvatarFallback } from '@/components/ui/avatar';
import { VerificationBadges } from '@/components/verification-badges';
import { Separator } from '@/components/ui/separator';
import { Star, MapPin, Briefcase, Award } from 'lucide-react';
import { format } from 'date-fns';

export default function ProviderProfilePage() {
  const { id } = useParams<{ id: string }>();
  const { lang } = useI18n();
  const { data: provider, isLoading } = useGetProvider(id!);
  const { data: reviewsData } = useListProviderReviews(id!);

  if (isLoading) {
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <Header />
        <main className="flex-1 flex items-center justify-center">
          <p className="text-muted-foreground">Loading...</p>
        </main>
        <Footer />
      </div>
    );
  }

  if (!provider) {
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <Header />
        <main className="flex-1 flex items-center justify-center">
          <p className="text-muted-foreground">Provider not found</p>
        </main>
        <Footer />
      </div>
    );
  }

  const initials = provider.displayName
    .split(' ')
    .map((n) => n[0])
    .join('')
    .toUpperCase()
    .slice(0, 2);

  const reviews = reviewsData?.data || [];

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Header />
      <main className="flex-1 py-12 sm:py-20">
        <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-5xl">
          <Card className="mb-8">
            <CardContent className="p-8 sm:p-12">
              <div className="flex flex-col md:flex-row gap-8">
                <Avatar className="h-32 w-32">
                  {provider.logoUrl && <AvatarImage src={provider.logoUrl} />}
                  <AvatarFallback className="bg-primary text-primary-foreground font-semibold text-3xl">
                    {initials}
                  </AvatarFallback>
                </Avatar>

                <div className="flex-1">
                  <h1 className="font-display text-3xl sm:text-4xl font-bold mb-4">
                    {provider.displayName}
                  </h1>

                  {provider.averageRating && (
                    <div className="flex items-center gap-3 mb-4">
                      <Star className="h-5 w-5 fill-accent text-accent" />
                      <span className="font-semibold text-lg">{provider.averageRating.toFixed(1)}</span>
                      <span className="text-muted-foreground">({provider.reviewCount} reviews)</span>
                    </div>
                  )}

                  <VerificationBadges badges={provider.badges} size="md" />
                </div>
              </div>

              {provider.bio && (
                <>
                  <Separator className="my-8" />
                  <div>
                    <h3 className="font-semibold text-lg mb-3">About</h3>
                    <p className="text-muted-foreground leading-relaxed">{provider.bio}</p>
                  </div>
                </>
              )}
            </CardContent>
          </Card>

          <div className="grid md:grid-cols-2 gap-6 mb-8">
            {provider.categoriesServed && provider.categoriesServed.length > 0 && (
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Briefcase className="h-5 w-5" />
                    Services
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <ul className="space-y-2">
                    {provider.categoriesServed.map((cat) => (
                      <li key={cat.id} className="text-sm">
                        • {lang === 'es' ? cat.nameEs : cat.name}
                      </li>
                    ))}
                  </ul>
                </CardContent>
              </Card>
            )}

            {provider.areasServed && provider.areasServed.length > 0 && (
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <MapPin className="h-5 w-5" />
                    Service Areas
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <ul className="space-y-2">
                    {provider.areasServed.map((area) => (
                      <li key={area.id} className="text-sm">
                        • {lang === 'es' ? area.nameEs : area.name}
                      </li>
                    ))}
                  </ul>
                </CardContent>
              </Card>
            )}
          </div>

          {reviews.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Award className="h-5 w-5" />
                  Reviews
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-6">
                {reviews.map((review) => (
                  <div key={review.id}>
                    <div className="flex items-center gap-2 mb-2">
                      {Array.from({ length: 5 }).map((_, i) => (
                        <Star
                          key={i}
                          className={`h-4 w-4 ${
                            i < review.overallRating
                              ? 'fill-accent text-accent'
                              : 'text-muted-foreground'
                          }`}
                        />
                      ))}
                      <span className="text-sm text-muted-foreground ml-2">
                        {review.monthYear && format(new Date(review.monthYear), 'MMM yyyy')}
                      </span>
                    </div>
                    {review.reviewText && (
                      <p className="text-muted-foreground mb-2">{review.reviewText}</p>
                    )}
                    {review.categoryName && (
                      <p className="text-sm text-muted-foreground">Service: {review.categoryName}</p>
                    )}
                    {review.providerResponse && (
                      <div className="mt-3 pl-4 border-l-2 border-muted">
                        <p className="text-sm font-medium mb-1">Provider Response</p>
                        <p className="text-sm text-muted-foreground">{review.providerResponse}</p>
                      </div>
                    )}
                    <Separator className="mt-6" />
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
        </div>
      </main>
      <Footer />
    </div>
  );
}

import { useState } from 'react';
import { Link } from 'wouter';
import { useI18n } from '@/contexts/i18n-context';
import { useListProviders, useListCategories, useListAreas } from '@workspace/api-client-react';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Avatar, AvatarImage, AvatarFallback } from '@/components/ui/avatar';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { VerificationBadges } from '@/components/verification-badges';
import { EmptyState } from '@/components/empty-state';
import { Star, Users } from 'lucide-react';

export default function ProvidersPage() {
  const { t, lang } = useI18n();
  const [categoryFilter, setCategoryFilter] = useState<string>('');
  const [areaFilter, setAreaFilter] = useState<string>('');

  const { data: categories } = useListCategories();
  const { data: areas } = useListAreas();
  const { data: providersResponse, isLoading } = useListProviders({
    categoryId: categoryFilter || undefined,
    areaId: areaFilter || undefined,
  });

  const providers = providersResponse?.data || [];

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Header />
      <main className="flex-1 py-12 sm:py-20">
        <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-6xl">
          <div className="mb-8">
            <h1 className="font-display text-4xl sm:text-5xl font-bold mb-4">{t('nav.providers')}</h1>
            <p className="text-lg text-muted-foreground mb-6">
              Browse our directory of verified service providers
            </p>

            <div className="flex flex-col sm:flex-row gap-4">
              <Select value={categoryFilter} onValueChange={setCategoryFilter}>
                <SelectTrigger className="w-full sm:w-64">
                  <SelectValue placeholder="All Categories" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="">All Categories</SelectItem>
                  {categories?.map((cat) => (
                    <SelectItem key={cat.id} value={cat.id}>
                      {lang === 'es' ? cat.nameEs : cat.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select value={areaFilter} onValueChange={setAreaFilter}>
                <SelectTrigger className="w-full sm:w-64">
                  <SelectValue placeholder="All Areas" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="">All Areas</SelectItem>
                  {areas?.map((area) => (
                    <SelectItem key={area.id} value={area.id}>
                      {lang === 'es' ? area.nameEs : area.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {isLoading ? (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
              {Array.from({ length: 6 }).map((_, i) => (
                <Card key={i} className="animate-pulse">
                  <CardHeader>
                    <div className="flex items-center gap-4">
                      <div className="h-16 w-16 rounded-full bg-muted"></div>
                      <div className="flex-1">
                        <div className="h-5 bg-muted rounded w-3/4 mb-2"></div>
                        <div className="h-4 bg-muted rounded w-1/2"></div>
                      </div>
                    </div>
                  </CardHeader>
                </Card>
              ))}
            </div>
          ) : providers.length > 0 ? (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
              {providers.map((provider) => {
                const initials = provider.displayName
                  .split(' ')
                  .map((n) => n[0])
                  .join('')
                  .toUpperCase()
                  .slice(0, 2);

                return (
                  <Link key={provider.id} href={`/providers/${provider.id}`}>
                    <Card className="hover:shadow-md transition-shadow cursor-pointer h-full">
                      <CardHeader>
                        <div className="flex items-start gap-4 mb-4">
                          <Avatar className="h-16 w-16">
                            {provider.logoUrl && <AvatarImage src={provider.logoUrl} />}
                            <AvatarFallback className="bg-primary text-primary-foreground font-semibold">
                              {initials}
                            </AvatarFallback>
                          </Avatar>
                          <div className="flex-1">
                            <CardTitle className="mb-2">{provider.displayName}</CardTitle>
                            {provider.averageRating ? (
                              <div className="flex items-center gap-2 text-sm mb-2">
                                <Star className="h-4 w-4 fill-accent text-accent" />
                                <span className="font-semibold">{provider.averageRating.toFixed(1)}</span>
                                <span className="text-muted-foreground">({provider.reviewCount})</span>
                              </div>
                            ) : (
                              <div className="text-sm text-muted-foreground mb-2">New Provider</div>
                            )}
                          </div>
                        </div>
                        <VerificationBadges badges={provider.badges} size="sm" />
                      </CardHeader>
                      {provider.bio && (
                        <CardContent>
                          <p className="text-sm text-muted-foreground line-clamp-3">{provider.bio}</p>
                        </CardContent>
                      )}
                    </Card>
                  </Link>
                );
              })}
            </div>
          ) : (
            <EmptyState
              icon={Users}
              title={t('common.noResults')}
              description="Try adjusting your filters"
            />
          )}
        </div>
      </main>
      <Footer />
    </div>
  );
}

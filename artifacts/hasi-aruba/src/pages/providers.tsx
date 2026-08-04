import { useState } from 'react';
import { Link } from 'wouter';
import { useI18n } from '@/contexts/i18n-context';
import { useListProviders, useListCategories, useListAreas } from '@workspace/api-client-react';
import { PageHead } from '@/components/PageHead';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { Button } from '@/components/ui/button';
import { Avatar, AvatarImage, AvatarFallback } from '@/components/ui/avatar';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { VerificationBadges } from '@/components/verification-badges';
import { EmptyState } from '@/components/empty-state';
import { Star, Users, ArrowRight, MapPin } from 'lucide-react';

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
    <div className="min-h-screen flex flex-col" style={{ background: '#FCFBF8' }}>
      <PageHead
        title="Maintenance Providers in Aruba | Hasi Aruba"
        description="Browse verified maintenance professionals in Aruba. Find providers for handyman work, AC service, plumbing, electrical work, and more."
        canonical="https://hasiaruba.com/providers"
      />
      <Header />
      <main className="flex-1">
        {/* Page header */}
        <div style={{ background: 'linear-gradient(135deg, #F6F1E8 0%, #EAF9F7 100%)' }} className="py-14 sm:py-20">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-6xl">
            <h1 className="font-display text-4xl sm:text-5xl font-bold mb-3" style={{ color: '#062B4F' }}>
              {t('nav.providers')}
            </h1>
            <p className="text-base mb-8" style={{ color: '#60758A' }}>
              {t('providers.subtitle')}
            </p>

            {/* Filters */}
            <div className="flex flex-col sm:flex-row gap-3">
              <Select value={categoryFilter} onValueChange={setCategoryFilter}>
                <SelectTrigger className="w-full sm:w-64 bg-white" style={{ borderColor: 'rgba(6,43,79,0.15)' }}>
                  <SelectValue placeholder={t('providers.filter.allCategories')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="">{t('providers.filter.allCategories')}</SelectItem>
                  {categories?.map((cat) => (
                    <SelectItem key={cat.id} value={cat.id}>
                      {lang === 'es' ? cat.nameEs : cat.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              <Select value={areaFilter} onValueChange={setAreaFilter}>
                <SelectTrigger className="w-full sm:w-64 bg-white" style={{ borderColor: 'rgba(6,43,79,0.15)' }}>
                  <SelectValue placeholder={t('providers.filter.allAreas')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="">{t('providers.filter.allAreas')}</SelectItem>
                  {areas?.map((area) => (
                    <SelectItem key={area.id} value={area.id}>
                      {lang === 'es' ? area.nameEs : area.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </div>

        <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-6xl py-10 sm:py-14">
          {isLoading ? (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
              {Array.from({ length: 6 }).map((_, i) => (
                <div
                  key={i}
                  className="rounded-2xl animate-pulse"
                  style={{ background: 'white', border: '1.5px solid rgba(6,43,79,0.08)', height: 220 }}
                />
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
                    <div
                      className="group rounded-2xl p-6 cursor-pointer transition-all hover:shadow-lg hover:-translate-y-0.5 flex flex-col h-full"
                      style={{ background: 'white', border: '1.5px solid rgba(6,43,79,0.08)' }}
                    >
                      {/* Header row */}
                      <div className="flex items-start gap-4 mb-4">
                        <Avatar className="h-14 w-14 flex-shrink-0">
                          {provider.logoUrl && <AvatarImage src={provider.logoUrl} />}
                          <AvatarFallback
                            className="text-sm font-bold text-white"
                            style={{ background: '#062B4F' }}
                          >
                            {initials}
                          </AvatarFallback>
                        </Avatar>
                        <div className="flex-1 min-w-0">
                          <h3 className="font-display font-bold text-base leading-snug mb-1 truncate" style={{ color: '#062B4F' }}>
                            {provider.displayName}
                          </h3>
                          {provider.averageRating ? (
                            <div className="flex items-center gap-1.5 text-sm">
                              <Star className="h-3.5 w-3.5 fill-[#FFB51B] text-[#FFB51B]" />
                              <span className="font-semibold" style={{ color: '#062B4F' }}>
                                {provider.averageRating.toFixed(1)}
                              </span>
                              <span style={{ color: '#60758A' }}>({provider.reviewCount})</span>
                            </div>
                          ) : (
                            <span
                              className="text-xs px-2 py-0.5 rounded-full font-medium"
                              style={{ background: '#EAF9F7', color: '#10A6A6' }}
                            >
                              {t('providers.newProvider')}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Badges */}
                      {provider.badges && (
                        <div className="mb-3">
                          <VerificationBadges badges={provider.badges} size="sm" />
                        </div>
                      )}

                      {/* Bio */}
                      {provider.bio && (
                        <p className="text-xs leading-relaxed line-clamp-2 flex-1 mb-4" style={{ color: '#60758A' }}>
                          {provider.bio}
                        </p>
                      )}

                      {/* Areas */}
                      {provider.areasServed && provider.areasServed.length > 0 && (
                        <div className="flex items-center gap-1.5 text-xs mb-4" style={{ color: '#60758A' }}>
                          <MapPin className="h-3 w-3 flex-shrink-0" />
                          <span className="truncate">
                            {provider.areasServed.slice(0, 2).map(a => lang === 'es' ? a.nameEs : a.name).join(', ')}
                            {provider.areasServed.length > 2 && ` +${provider.areasServed.length - 2}`}
                          </span>
                        </div>
                      )}

                      {/* CTA */}
                      <div className="flex items-center justify-between mt-auto pt-3" style={{ borderTop: '1px solid rgba(6,43,79,0.06)' }}>
                        <span className="text-xs font-medium" style={{ color: '#10A6A6' }}>
                          {t('providers.viewProfile')}
                        </span>
                        <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" style={{ color: '#10A6A6' }} />
                      </div>
                    </div>
                  </Link>
                );
              })}
            </div>
          ) : (
            <EmptyState
              icon={Users}
              title={t('common.noResults')}
              description={t('providers.adjustFilters')}
            />
          )}
        </div>
      </main>
      <Footer />
    </div>
  );
}

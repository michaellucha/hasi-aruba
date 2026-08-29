import { Link, useParams } from 'wouter';
import { useI18n } from '@/contexts/i18n-context';
import { useGetProvider, useListProviderReviews } from '@workspace/api-client-react';
import { PageHead } from '@/components/PageHead';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { Button } from '@/components/ui/button';
import { Avatar, AvatarImage, AvatarFallback } from '@/components/ui/avatar';
import { VerificationBadges } from '@/components/verification-badges';
import { Separator } from '@/components/ui/separator';
import { Star, MapPin, Briefcase, ArrowRight, ArrowLeft, Award, Camera } from 'lucide-react';
import { format } from 'date-fns';

export default function ProviderProfilePage() {
  const { id } = useParams<{ id: string }>();
  const { lang, t } = useI18n();
  const { data: provider, isLoading } = useGetProvider(id!);
  const { data: reviewsData } = useListProviderReviews(id!);

  if (isLoading) {
    return (
      <div className="min-h-screen flex flex-col" style={{ background: '#FCFBF8' }}>
        <PageHead noIndex title="Provider Profile | Hasi Aruba" />
        <Header />
        <main className="flex-1 flex items-center justify-center">
          <p style={{ color: '#60758A' }}>{t('common.loading')}</p>
        </main>
        <Footer />
      </div>
    );
  }

  if (!provider) {
    return (
      <div className="min-h-screen flex flex-col" style={{ background: '#FCFBF8' }}>
        <PageHead noIndex title="Provider Not Found | Hasi Aruba" />
        <Header />
        <main className="flex-1 flex items-center justify-center">
          <p style={{ color: '#60758A' }}>{t('providerProfile.notFound')}</p>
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
    <div className="min-h-screen flex flex-col" style={{ background: '#FCFBF8' }}>
      <PageHead
        title={`${provider.displayName} | Hasi Aruba`}
        description={`View the profile, services, and reviews for ${provider.displayName} — a verified maintenance professional on Hasi Aruba.`}
        canonical={`https://hasiaruba.com/providers/${id}`}
      />
      <Header />
      <main className="flex-1">
        {/* Hero header */}
        <div style={{ background: 'linear-gradient(135deg, #062B4F 0%, #084C74 100%)' }} className="py-12 sm:py-16">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-5xl">
            {/* Back */}
            <Link href="/providers">
              <button className="flex items-center gap-1.5 text-sm mb-8 transition-colors hover:text-white" style={{ color: 'rgba(255,255,255,0.65)' }}>
                <ArrowLeft className="h-4 w-4" />
                {t('providerProfile.backToProviders')}
              </button>
            </Link>

            <div className="flex flex-col sm:flex-row gap-6 sm:gap-8 items-start sm:items-center">
              <Avatar className="h-24 w-24 sm:h-28 sm:w-28 flex-shrink-0 ring-4 ring-white/20">
                {(provider.invoiceLogoUrl ?? provider.logoUrl) && (
                  <AvatarImage src={provider.invoiceLogoUrl ?? provider.logoUrl ?? undefined} />
                )}
                <AvatarFallback
                  className="text-2xl font-bold text-white"
                  style={{ background: '#10A6A6' }}
                >
                  {initials}
                </AvatarFallback>
              </Avatar>

              <div className="flex-1">
                <h1 className="font-display text-3xl sm:text-4xl font-bold text-white mb-2">
                  {provider.displayName}
                </h1>

                {provider.averageRating ? (
                  <div className="flex items-center gap-2 mb-3">
                    <div className="flex">
                      {Array.from({ length: 5 }).map((_, i) => (
                        <Star
                          key={i}
                          className="h-4 w-4"
                          style={{
                            fill: i < Math.round(provider.averageRating!) ? '#FFB51B' : 'transparent',
                            color: i < Math.round(provider.averageRating!) ? '#FFB51B' : 'rgba(255,255,255,0.3)',
                          }}
                        />
                      ))}
                    </div>
                    <span className="font-semibold text-white">{provider.averageRating.toFixed(1)}</span>
                    <span style={{ color: 'rgba(255,255,255,0.65)' }}>({provider.reviewCount} {t('providerProfile.reviews')})</span>
                  </div>
                ) : (
                  <span
                    className="inline-block text-xs px-3 py-1 rounded-full font-medium mb-3"
                    style={{ background: 'rgba(16,166,166,0.25)', color: '#10A6A6' }}
                  >
                    {t('providers.newProvider')}
                  </span>
                )}

                <VerificationBadges badges={provider.badges} size="md" />
              </div>

              {/* CTA */}
              <div className="flex-shrink-0">
                <Link href={`/request?provider=${provider.id}&providerName=${encodeURIComponent(provider.displayName)}`}>
                  <Button
                    size="lg"
                    className="gap-2 h-12 px-6 font-semibold shadow-lg"
                    style={{ background: '#10A6A6' }}
                  >
                    {t('providerProfile.requestCta')}
                    <ArrowRight className="h-4 w-4" />
                  </Button>
                </Link>
              </div>
            </div>
          </div>
        </div>

        {/* Body */}
        <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-5xl py-10 sm:py-14 space-y-8">
          {/* About */}
          {provider.bio && (
            <div
              className="rounded-2xl p-8"
              style={{ background: 'white', border: '1.5px solid rgba(6,43,79,0.08)' }}
            >
              <h2 className="font-display text-xl font-bold mb-4" style={{ color: '#062B4F' }}>
                {t('providerProfile.about')}
              </h2>
              <p className="leading-relaxed" style={{ color: '#60758A' }}>{provider.bio}</p>
            </div>
          )}

          {/* Services & Areas */}
          <div className="grid md:grid-cols-2 gap-6">
            {provider.categoriesServed && provider.categoriesServed.length > 0 && (
              <div
                className="rounded-2xl p-6"
                style={{ background: 'white', border: '1.5px solid rgba(6,43,79,0.08)' }}
              >
                <h2 className="font-display text-lg font-bold mb-4 flex items-center gap-2" style={{ color: '#062B4F' }}>
                  <Briefcase className="h-5 w-5" style={{ color: '#10A6A6' }} />
                  {t('providerProfile.services')}
                </h2>
                <ul className="space-y-2">
                  {provider.categoriesServed.map((cat) => (
                    <li key={cat.id} className="flex items-center gap-2 text-sm" style={{ color: '#60758A' }}>
                      <span className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ background: '#10A6A6' }} />
                      {lang === 'es' ? cat.nameEs : cat.name}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {provider.areasServed && provider.areasServed.length > 0 && (
              <div
                className="rounded-2xl p-6"
                style={{ background: 'white', border: '1.5px solid rgba(6,43,79,0.08)' }}
              >
                <h2 className="font-display text-lg font-bold mb-4 flex items-center gap-2" style={{ color: '#062B4F' }}>
                  <MapPin className="h-5 w-5" style={{ color: '#10A6A6' }} />
                  {t('providerProfile.areas')}
                </h2>
                <ul className="space-y-2">
                  {provider.areasServed.map((area) => (
                    <li key={area.id} className="flex items-center gap-2 text-sm" style={{ color: '#60758A' }}>
                      <span className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ background: '#10A6A6' }} />
                      {lang === 'es' ? area.nameEs : area.name}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          {/* Work Gallery */}
          {provider.workPhotos && provider.workPhotos.length > 0 ? (
            <div
              className="rounded-2xl p-8"
              style={{ background: 'white', border: '1.5px solid rgba(6,43,79,0.08)' }}
            >
              <h2 className="font-display text-xl font-bold mb-6 flex items-center gap-2" style={{ color: '#062B4F' }}>
                <Camera className="h-5 w-5" style={{ color: '#10A6A6' }} />
                {t('providerProfile.gallery')}
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {provider.workPhotos.map((photo) => {
                  // Use the persisted mediaType from the API (reliable for UUID object paths).
                  // Fall back to extension check only for legacy records without mediaType.
                  const photoAny = photo as typeof photo & { mediaType?: string };
                  const isVideo = photoAny.mediaType === 'video';
                  return (
                    <div
                      key={photo.id}
                      className="aspect-square rounded-xl overflow-hidden"
                      style={{ border: '1px solid rgba(6,43,79,0.08)' }}
                    >
                      {isVideo ? (
                        <video
                          src={photo.url}
                          controls
                          playsInline
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <img
                          src={photo.url}
                          alt={photo.caption ?? t('providerProfile.gallery')}
                          className="w-full h-full object-cover"
                          loading="lazy"
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div
              className="rounded-2xl p-8 text-center"
              style={{ background: 'white', border: '1.5px solid rgba(6,43,79,0.08)' }}
            >
              <h2 className="font-display text-xl font-bold mb-4 flex items-center justify-center gap-2" style={{ color: '#062B4F' }}>
                <Camera className="h-5 w-5" style={{ color: '#10A6A6' }} />
                {t('providerProfile.gallery')}
              </h2>
              <div className="flex flex-col items-center gap-3 py-4">
                <div
                  className="h-14 w-14 rounded-full flex items-center justify-center"
                  style={{ background: 'rgba(16,166,166,0.1)' }}
                >
                  <Camera className="h-7 w-7" style={{ color: '#10A6A6' }} />
                </div>
                <p className="text-sm" style={{ color: '#60758A' }}>{t('providerProfile.noPhotos')}</p>
              </div>
            </div>
          )}

          {/* Reviews */}
          {reviews.length > 0 && (
            <div
              className="rounded-2xl p-8"
              style={{ background: 'white', border: '1.5px solid rgba(6,43,79,0.08)' }}
            >
              <h2 className="font-display text-xl font-bold mb-6 flex items-center gap-2" style={{ color: '#062B4F' }}>
                <Award className="h-5 w-5" style={{ color: '#FFB51B' }} />
                {t('providerProfile.reviews')}
              </h2>
              <div className="space-y-6">
                {reviews.map((review, idx) => (
                  <div key={review.id}>
                    <div className="flex items-center gap-2 mb-2 flex-wrap">
                      <div className="flex">
                        {Array.from({ length: 5 }).map((_, i) => (
                          <Star
                            key={i}
                            className="h-4 w-4"
                            style={{
                              fill: i < review.overallRating ? '#FFB51B' : 'transparent',
                              color: i < review.overallRating ? '#FFB51B' : '#CBD5E1',
                            }}
                          />
                        ))}
                      </div>
                      <span className="text-xs" style={{ color: '#60758A' }}>
                        {review.createdAt && format(new Date(review.createdAt), 'MMM yyyy')}
                      </span>
                      {review.reviewType === 'admin_direct' && (
                        <span
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium"
                          style={{ background: 'rgba(16,166,166,0.1)', color: '#10A6A6', border: '1px solid rgba(16,166,166,0.25)' }}
                        >
                          <Award className="h-3 w-3" />
                          {t('providerProfile.verifiedManagedAssignment')}
                        </span>
                      )}
                      {review.reviewType !== 'admin_direct' && review.reviewerFirstName && (
                        <span className="text-xs" style={{ color: '#60758A' }}>— {review.reviewerFirstName}</span>
                      )}
                    </div>
                    {review.reviewText && (
                      <p className="text-sm leading-relaxed mb-2" style={{ color: '#60758A' }}>{review.reviewText}</p>
                    )}
                    {review.categoryName && (
                      <p className="text-xs" style={{ color: '#60758A' }}>
                        {t('providerProfile.service')}: {review.categoryName}
                      </p>
                    )}
                    {review.providerResponse && (
                      <div className="mt-3 pl-4 rounded-r-lg py-2" style={{ borderLeft: '3px solid #10A6A6' }}>
                        <p className="text-xs font-semibold mb-1" style={{ color: '#062B4F' }}>
                          {t('providerProfile.providerResponse')}
                        </p>
                        <p className="text-xs" style={{ color: '#60758A' }}>{review.providerResponse}</p>
                      </div>
                    )}
                    {idx < reviews.length - 1 && <Separator className="mt-6" />}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* CTA */}
          <div
            className="rounded-2xl p-8 text-center"
            style={{ background: '#EAF9F7', border: '1.5px solid rgba(16,166,166,0.2)' }}
          >
            <h3 className="font-display text-xl font-bold mb-2" style={{ color: '#062B4F' }}>
              {t('providerProfile.ctaTitle')}
            </h3>
            <p className="text-sm mb-6" style={{ color: '#60758A' }}>
              {t('providerProfile.ctaText')}
            </p>
            <Link href={`/request?provider=${provider.id}&providerName=${encodeURIComponent(provider.displayName)}`}>
              <Button
                size="lg"
                className="gap-2 h-12 px-8 font-semibold shadow-md"
                style={{ background: '#10A6A6' }}
              >
                {t('providerProfile.requestCta')}
                <ArrowRight className="h-4 w-4" />
              </Button>
            </Link>
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}

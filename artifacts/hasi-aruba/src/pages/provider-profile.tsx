import type { ReactNode } from 'react';
import { Link, useParams } from 'wouter';
import { useI18n } from '@/contexts/i18n-context';
import {
  useGetProvider, useListProviderReviews, type Review,
} from '@workspace/api-client-react';
import { PageHead } from '@/components/PageHead';
import { Avatar, AvatarImage, AvatarFallback } from '@/components/ui/avatar';
import { CARD } from '@/components/customer/coast';
import {
  PublicPage, PageBand, CloseBand, RequestClose, Pills, MID, OVERLAP, H3, ICON_TILE, PANEL,
} from '@/components/island/page';
import { homeCopy } from '@/components/island/home-copy';
import { PROVIDER_BADGES, badgeCopy } from '@/components/island/provider-badges';
import {
  ArrowRight, Award, Camera, MapPin, MessageSquareText, Star, UserRound, Wrench, type LucideIcon,
} from 'lucide-react';

type Lang = 'en' | 'es';

const COPY = {
  en: {
    rating: 'Rating',
    outOf5: (n: number) => `${n} out of 5`,
    review: 'review',
    notFoundText: 'Check the link, or look through all the providers.',
    errorTitle: 'We could not load this profile',
    errorText: 'Check your connection and try again.',
  },
  es: {
    rating: 'Calificación',
    outOf5: (n: number) => `${n} de 5`,
    review: 'reseña',
    notFoundText: 'Revisa el enlace o mira todos los proveedores.',
    errorTitle: 'No pudimos cargar este perfil',
    errorText: 'Revisa tu conexión e inténtalo de nuevo.',
  },
} satisfies Record<Lang, unknown>;

const TEXT = 'text-[16px] leading-[1.6] text-[#3E546A]';
const BACK_HREF = '/providers';

/** Five stars, `filled` of them yellow. The number is read out, the stars are not. */
function Stars({ filled, label, onNavy }: { filled: number; label: string; onNavy?: boolean }) {
  return (
    <span className="inline-flex items-center gap-0.5">
      <span className="sr-only">{label}</span>
      {Array.from({ length: 5 }).map((_, i) => (
        <Star
          key={i}
          aria-hidden="true"
          className={`h-[18px] w-[18px] ${i < filled ? 'fill-hasi-warm-yellow text-hasi-warm-yellow' : onNavy ? 'fill-transparent text-white/30' : 'fill-transparent text-[#C9D3DC]'}`}
        />
      ))}
    </span>
  );
}

/** The icon and heading that open a block of the profile. */
function BlockHead({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <div className="flex items-center gap-3.5">
      <span className={ICON_TILE}><Icon aria-hidden="true" className="h-6 w-6" /></span>
      <h2 className={`${H3} min-w-0 break-words first-letter:uppercase`}>{children}</h2>
    </div>
  );
}

export default function ProviderProfilePage() {
  const { id } = useParams<{ id: string }>();
  const { lang, t } = useI18n();
  const c = COPY[lang];
  const { data: provider, isLoading, error, isFetching, refetch } = useGetProvider(id!);
  // The reviews route only knows the provider's id, and this page also opens by profile slug.
  const { data: reviewsData } = useListProviderReviews(provider?.id ?? id!);
  const back = { href: BACK_HREF, label: t('providerProfile.backToProviders') };

  if (isLoading) {
    return (
      <PublicPage>
        <PageHead noIndex title="Provider Profile | Hasi Aruba" />
        <PageBand
          slim
          lift
          back={back}
          title={
            <>
              <span className="sr-only">{t('common.loading')}</span>
              <span aria-hidden="true" className="flex items-center gap-4">
                <span className="h-16 w-16 flex-none rounded-[18px_18px_18px_6px] bg-white/15 min-[701px]:h-[72px] min-[701px]:w-[72px]" />
                <span className="block h-9 w-[min(20rem,60%)] rounded-lg bg-white/15" />
              </span>
            </>
          }
        >
          <span aria-hidden="true" className="mt-5 block h-5 w-44 rounded-md bg-white/10" />
        </PageBand>
        <section className="pb-12 md:pb-[72px]">
          <div aria-hidden="true" className={`${MID} ${OVERLAP} grid gap-5`}>
            <div className={`${CARD} p-6 sm:p-9`}>
              <span className="block h-6 w-40 rounded-md bg-hasi-sand" />
              <span className="mt-6 block h-4 w-full rounded-md bg-hasi-sand" />
              <span className="mt-3 block h-4 w-11/12 rounded-md bg-hasi-sand" />
              <span className="mt-3 block h-4 w-3/5 rounded-md bg-hasi-sand" />
            </div>
            <div className={`${CARD} p-6 sm:p-9`}>
              <span className="block h-6 w-48 rounded-md bg-hasi-sand" />
              <span className="mt-6 block h-4 w-4/5 rounded-md bg-hasi-sand" />
              <span className="mt-3 block h-4 w-2/5 rounded-md bg-hasi-sand" />
            </div>
          </div>
        </section>
      </PublicPage>
    );
  }

  if (!provider) {
    // Anything but "no such provider" (the network, the server) can be tried again.
    const failed = Boolean(error) && error?.status !== 404;
    return (
      <PublicPage>
        <PageHead noIndex title="Provider Not Found | Hasi Aruba" />
        <PageBand
          slim
          title={failed ? c.errorTitle : t('providerProfile.notFound')}
          lede={failed ? c.errorText : c.notFoundText}
        >
          <div className="actions">
            {failed && (
              <button type="button" className="btn btn-yellow" disabled={isFetching} onClick={() => refetch()}>
                {homeCopy[lang].retry}
              </button>
            )}
            <Link className={failed ? 'btn btn-ghost' : 'btn btn-yellow'} href={BACK_HREF}>
              {t('providerProfile.backToProviders')}
            </Link>
          </div>
        </PageBand>
        <div className="h-10 md:h-16" />
        <RequestClose />
      </PublicPage>
    );
  }

  const initials = provider.displayName
    .split(' ')
    .map((n) => n[0])
    .join('')
    .toUpperCase()
    .slice(0, 2);

  // The API answers { reviews, averageRating, totalCount }; the generated type still says { data, total }.
  const reviewsBody = reviewsData as (typeof reviewsData & { reviews?: Review[] }) | undefined;
  const reviews = reviewsBody?.reviews ?? reviewsBody?.data ?? [];

  const logo = provider.invoiceLogoUrl ?? provider.logoUrl;
  const badges = PROVIDER_BADGES.filter((b) => provider.badges?.[b.key]);
  const services = provider.categoriesServed ?? [];
  const areas = provider.areasServed ?? [];
  const requestHref = `/request?provider=${provider.id}&providerName=${encodeURIComponent(provider.displayName)}`;
  const reviewDate = (iso: string) =>
    new Date(iso).toLocaleDateString(lang === 'es' ? 'es' : 'en', { month: 'short', year: 'numeric' });

  return (
    <PublicPage>
      <PageHead
        title={`${provider.displayName} | Hasi Aruba`}
        description={`View the profile, services, and reviews for ${provider.displayName} — a verified maintenance professional on Hasi Aruba.`}
        canonical={`https://hasiaruba.com/providers/${id}`}
      />
      <PageBand
        slim
        lift
        back={back}
        title={
          <span className="flex items-center gap-4">
            <Avatar className="h-16 w-16 self-start rounded-[18px_18px_18px_6px] bg-white min-[701px]:h-[72px] min-[701px]:w-[72px]">
              {logo && <AvatarImage src={logo} alt="" className="object-cover" />}
              {/* Drawn by CSS so the initials stay out of the h1's own text. */}
              <AvatarFallback
                aria-hidden="true"
                data-initials={initials}
                className="rounded-none bg-hasi-turquoise text-[24px] font-bold leading-none tracking-normal text-hasi-navy before:content-[attr(data-initials)]"
              />
            </Avatar>
            <span className="min-w-0">{provider.displayName}</span>
          </span>
        }
      >
        {provider.averageRating ? (
          <p className="mt-5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[16px]">
            <Stars onNavy filled={Math.round(provider.averageRating)} label={c.rating} />
            <span className="font-semibold text-white">{provider.averageRating.toFixed(1)}</span>
            <span className="text-[#d6e8f4]">
              ({provider.reviewCount} {provider.reviewCount === 1 ? c.review : t('providerProfile.reviews')})
            </span>
          </p>
        ) : (
          <p className="mt-5 inline-flex min-h-8 items-center rounded-full bg-white/12 px-3.5 text-[14px] font-semibold text-[#78eee0]">
            {t('providers.newProvider')}
          </p>
        )}

        {badges.length > 0 && (
          <ul className="m-0 mt-4 flex list-none flex-wrap gap-2 p-0">
            {badges.map(({ key, icon: Icon }) => (
              <li key={key} title={badgeCopy[lang][key][1]} className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-3 text-[14px] font-medium text-[#eef8fd]">
                <Icon aria-hidden="true" className={`h-4 w-4 flex-none ${key === 'hasiPreferred' ? 'text-hasi-warm-yellow' : 'text-[#78eee0]'}`} />
                {badgeCopy[lang][key][0]}
              </li>
            ))}
          </ul>
        )}

        <div className="actions">
          <Link className="btn btn-yellow" href={requestHref}>
            {t('providerProfile.requestCta')}
            <ArrowRight aria-hidden="true" className="h-5 w-5" />
          </Link>
        </div>
        {/* Room between the button and the card that rises into the band. */}
        <div aria-hidden="true" className="h-3" />
      </PageBand>

      <section className="pb-12 md:pb-[72px]">
        <div className={`${MID} ${OVERLAP} grid gap-5`}>
          {/* About, with what they do and where */}
          {(provider.bio || services.length > 0 || areas.length > 0) && (
            <div className={`${CARD} grid gap-x-10 gap-y-8 p-6 sm:p-9 ${provider.bio ? 'md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]' : ''}`}>
              {provider.bio && (
                <div className="min-w-0">
                  <BlockHead icon={UserRound}>{t('providerProfile.about')}</BlockHead>
                  <p className={`${TEXT} mt-4 whitespace-pre-line break-words`}>{provider.bio}</p>
                </div>
              )}
              {(services.length > 0 || areas.length > 0) && (
                <div className={`grid min-w-0 content-start gap-8 ${provider.bio ? 'border-t border-hasi-line pt-8 md:border-l md:border-t-0 md:pl-10 md:pt-0' : 'md:grid-cols-2 md:gap-10'}`}>
                  {services.length > 0 && (
                    <div className="min-w-0">
                      <BlockHead icon={Wrench}>{t('providerProfile.services')}</BlockHead>
                      <Pills className="mt-4" items={services.map((cat) => (lang === 'es' ? cat.nameEs : cat.name))} />
                    </div>
                  )}
                  {areas.length > 0 && (
                    <div className="min-w-0">
                      <BlockHead icon={MapPin}>{t('providerProfile.areas')}</BlockHead>
                      <Pills className="mt-4" items={areas.map((area) => (lang === 'es' ? area.nameEs : area.name))} />
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Work gallery */}
          <div className={`${CARD} p-6 sm:p-9`}>
            <BlockHead icon={Camera}>{t('providerProfile.gallery')}</BlockHead>
            {provider.workPhotos && provider.workPhotos.length > 0 ? (
              <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                {provider.workPhotos.map((photo) => {
                  // Use the persisted mediaType from the API (reliable for UUID object paths).
                  // Fall back to extension check only for legacy records without mediaType.
                  const photoAny = photo as typeof photo & { mediaType?: string };
                  const isVideo = photoAny.mediaType === 'video';
                  return (
                    <div key={photo.id} className="aspect-square overflow-hidden rounded-[14px_14px_14px_5px] bg-hasi-sand">
                      {isVideo ? (
                        <video
                          src={photo.url}
                          controls
                          playsInline
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <img
                          src={photo.url}
                          alt={photo.caption ?? t('providerProfile.gallery')}
                          className="h-full w-full object-cover"
                          loading="lazy"
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className={`${TEXT} mt-4`}>{t('providerProfile.noPhotos')}</p>
            )}
          </div>

          {/* Reviews */}
          {reviews.length > 0 && (
            <div className={`${CARD} p-6 sm:p-9`}>
              <BlockHead icon={MessageSquareText}>{t('providerProfile.reviews')}</BlockHead>
              <ul className="m-0 mt-6 list-none divide-y divide-hasi-line border-t border-hasi-line p-0">
                {reviews.map((review) => (
                  <li key={review.id} className="py-6 last:pb-0">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                      <Stars filled={review.overallRating} label={c.outOf5(review.overallRating)} />
                      {review.reviewType !== 'admin_direct' && review.reviewerFirstName && (
                        <span className="text-[15px] font-semibold text-hasi-navy">{review.reviewerFirstName}</span>
                      )}
                      {review.reviewType === 'admin_direct' && (
                        <span className="inline-flex min-h-7 items-center gap-1.5 rounded-full bg-hasi-light-aqua px-3 text-[13px] font-semibold text-hasi-aqua-ink">
                          <Award aria-hidden="true" className="h-3.5 w-3.5 flex-none" />
                          {t('providerProfile.verifiedManagedAssignment')}
                        </span>
                      )}
                      <span className="text-[14px] text-[#3E546A] sm:ml-auto">
                        {review.createdAt && reviewDate(review.createdAt)}
                      </span>
                    </div>
                    {review.reviewText && (
                      <p className={`${TEXT} mt-3 max-w-[70ch] whitespace-pre-line break-words`}>{review.reviewText}</p>
                    )}
                    {review.categoryName && (
                      <p className="mt-2 text-[14px] text-[#3E546A]">
                        {t('providerProfile.service')}: {review.categoryName}
                      </p>
                    )}
                    {review.providerResponse && (
                      <div className={`${PANEL} mt-4 max-w-[70ch]`}>
                        <p className="text-[14px] font-semibold text-hasi-navy">{t('providerProfile.providerResponse')}</p>
                        <p className="mt-1 whitespace-pre-line break-words text-[15px] leading-[1.55] text-[#3E546A]">{review.providerResponse}</p>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </section>

      <CloseBand
        title={t('providerProfile.ctaTitle')}
        note={t('providerProfile.ctaText')}
        cta={t('providerProfile.requestCta')}
        href={requestHref}
      />
    </PublicPage>
  );
}

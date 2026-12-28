import { useState, type ReactNode } from 'react';
import { Link } from 'wouter';
import { useI18n } from '@/contexts/i18n-context';
import {
  useListProviders, useListCategories, useListAreas,
} from '@workspace/api-client-react';
import { PageHead } from '@/components/PageHead';
import { Avatar, AvatarImage, AvatarFallback } from '@/components/ui/avatar';
import { CARD, BTN_QUIET, FIELD, LABEL } from '@/components/customer/coast';
import {
  PublicPage, PageBand, RequestClose, WRAP, OVERLAP, H3, ICON_TILE,
} from '@/components/island/page';
import { homeCopy } from '@/components/island/home-copy';
import { PROVIDER_BADGES, badgeCopy } from '@/components/island/provider-badges';
import {
  ArrowRight, ChevronDown, CloudOff, MapPin, SearchX, Star, Users, Wrench, X, type LucideIcon,
} from 'lucide-react';

type Lang = 'en' | 'es';

const COPY = {
  en: {
    eyebrow: 'Local pros in Aruba',
    filters: 'Filter providers',
    service: 'Service',
    area: 'Area',
    count: (n: number) => (n === 1 ? '1 provider' : `${n} providers`),
    showing: (n: number, total: number) => `Showing ${n} of ${total} providers`,
    clear: 'Clear filters',
    rating: 'Rating',
    review: 'review',
    services: 'Services',
    areas: 'Areas',
    noMatchTitle: 'No providers match these filters',
    noMatchText: 'Try another service or area. Or post your request and local pros will send you prices.',
    noneTitle: 'No providers are listed yet',
    noneText: 'You can still post your request. Local pros send prices, and you choose who to hire.',
    postRequest: 'Post a request',
    errorTitle: 'We could not load the providers',
    errorText: 'Check your connection and try again.',
  },
  es: {
    eyebrow: 'Profesionales locales en Aruba',
    filters: 'Filtrar proveedores',
    service: 'Servicio',
    area: 'Área',
    count: (n: number) => (n === 1 ? '1 proveedor' : `${n} proveedores`),
    showing: (n: number, total: number) => `Mostrando ${n} de ${total} proveedores`,
    clear: 'Quitar filtros',
    rating: 'Calificación',
    review: 'reseña',
    services: 'Servicios',
    areas: 'Áreas',
    noMatchTitle: 'Ningún proveedor coincide con estos filtros',
    noMatchText: 'Prueba con otro servicio u otra área. O envía tu solicitud y profesionales locales te enviarán sus precios.',
    noneTitle: 'Todavía no hay proveedores en la lista',
    noneText: 'Igual puedes enviar tu solicitud. Profesionales locales te envían sus precios y tú eliges.',
    postRequest: 'Enviar una solicitud',
    errorTitle: 'No pudimos cargar los proveedores',
    errorText: 'Revisa tu conexión e inténtalo de nuevo.',
  },
} satisfies Record<Lang, unknown>;

const TEXT = 'text-[15px] leading-[1.5] text-[#3E546A]';
const TILE = 'rounded-[16px_16px_16px_5px]';
/** BTN_QUIET for the sand page itself: white, so it shows. */
const BTN_ON_SAND = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-[14px] bg-white px-4 text-[15px] font-semibold text-hasi-navy transition-[background-color] duration-150 hover:bg-hasi-light-aqua';

/** A labelled dropdown on the filter card. */
function FilterSelect({ id, label, value, onChange, children }: {
  id: string; label: string; value: string; onChange: (value: string) => void; children: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <label htmlFor={id} className={LABEL}>{label}</label>
      <div className="relative mt-1.5">
        <select
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={`${FIELD} cursor-pointer appearance-none truncate pr-11`}
        >
          {children}
        </select>
        <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-hasi-aqua-ink" />
      </div>
    </div>
  );
}

/** Loading, empty and error share one card: an icon, what happened, and the way on. */
function Notice({ icon: Icon, title, text, children }: {
  icon: LucideIcon; title: string; text: string; children: ReactNode;
}) {
  return (
    <div className={`${CARD} flex flex-col gap-5 p-6 sm:flex-row sm:items-start sm:gap-6 sm:p-9`}>
      <span className={ICON_TILE}><Icon aria-hidden="true" className="h-6 w-6" /></span>
      <div className="min-w-0">
        <h3 className={H3}>{title}</h3>
        <p className="mt-2 max-w-[56ch] text-[16px] leading-[1.55] text-[#3E546A]">{text}</p>
        <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-2">{children}</div>
      </div>
    </div>
  );
}

/** The shape of a provider card while the list loads. Still, not pulsing. */
function SkeletonCard() {
  return (
    <li className={`${CARD} p-5 sm:p-7`}>
      <div className="flex items-center gap-4">
        <span className={`h-14 w-14 flex-none bg-hasi-sand ${TILE}`} />
        <div className="min-w-0 flex-1">
          <span className="block h-5 w-3/5 rounded-md bg-hasi-sand" />
          <span className="mt-2.5 block h-4 w-2/5 rounded-md bg-hasi-sand" />
        </div>
      </div>
      <span className="mt-6 block h-4 w-full rounded-md bg-hasi-sand" />
      <span className="mt-2.5 block h-4 w-4/5 rounded-md bg-hasi-sand" />
      <span className="mt-6 block h-11 w-36 rounded-[14px] bg-hasi-sand" />
    </li>
  );
}

export default function ProvidersPage() {
  const { t, lang } = useI18n();
  const c = COPY[lang];
  const [categoryFilter, setCategoryFilter] = useState<string>('');
  const [areaFilter, setAreaFilter] = useState<string>('');

  const { data: categories } = useListCategories();
  const { data: areas } = useListAreas();
  const { data: providersResponse, isLoading, isError, isFetching, refetch } = useListProviders({
    categoryId: categoryFilter || undefined,
    areaId: areaFilter || undefined,
  });

  const providers = providersResponse?.data || [];
  const total = providersResponse?.total ?? providers.length;
  const filtered = Boolean(categoryFilter || areaFilter);
  const clearFilters = () => {
    setCategoryFilter('');
    setAreaFilter('');
  };
  const requestLink = (
    <Link className="text-link" href="/request">
      {c.postRequest}
      <ArrowRight aria-hidden="true" className="h-5 w-5" />
    </Link>
  );

  return (
    <PublicPage>
      <PageHead
        title="Maintenance Providers in Aruba | Hasi Aruba"
        description="Browse verified maintenance professionals in Aruba. Find providers for handyman work, AC service, plumbing, electrical work, and more."
        canonical="https://hasiaruba.com/providers"
      />
      <PageBand lift eyebrow={c.eyebrow} title={t('nav.providers')} lede={t('providers.subtitle')} />

      <section className="pb-12 md:pb-[72px]">
        <div className={WRAP}>
          {/* Filters */}
          <div
            role="search"
            aria-label={c.filters}
            className={`${CARD} ${OVERLAP} grid gap-4 p-5 sm:grid-cols-2 sm:gap-5 sm:p-7`}
          >
            <FilterSelect id="providers-category" label={c.service} value={categoryFilter} onChange={setCategoryFilter}>
              <option value="">{t('providers.filter.allCategories')}</option>
              {categories?.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {lang === 'es' ? cat.nameEs : cat.name}
                </option>
              ))}
            </FilterSelect>
            <FilterSelect id="providers-area" label={c.area} value={areaFilter} onChange={setAreaFilter}>
              <option value="">{t('providers.filter.allAreas')}</option>
              {areas?.map((area) => (
                <option key={area.id} value={area.id}>
                  {lang === 'es' ? area.nameEs : area.name}
                </option>
              ))}
            </FilterSelect>
          </div>

          {/* How many, and the way back to all of them */}
          <div
            aria-live="polite"
            className={`flex flex-wrap items-center justify-between gap-x-6 gap-y-2 ${isError && !filtered ? 'mt-4 md:mt-6' : 'mt-8 min-h-11 md:mt-10'}`}
          >
            {/* When the list fails, the notice below is the only heading. */}
            {!isError && (
              <h2 className={H3}>
                {isLoading
                  ? t('common.loading')
                  : total > providers.length
                    ? c.showing(providers.length, total)
                    : c.count(providers.length)}
              </h2>
            )}
            {filtered && (
              <button type="button" onClick={clearFilters} className={`${BTN_ON_SAND} ml-auto`}>
                <X aria-hidden="true" className="h-4 w-4" />
                {c.clear}
              </button>
            )}
          </div>

          <div className="mt-4">
            {isLoading ? (
              <ul aria-hidden="true" className="m-0 grid list-none gap-5 p-0 md:grid-cols-2">
                {Array.from({ length: 4 }).map((_, i) => <SkeletonCard key={i} />)}
              </ul>
            ) : isError ? (
              <Notice icon={CloudOff} title={c.errorTitle} text={c.errorText}>
                <button type="button" className="btn btn-navy" disabled={isFetching} onClick={() => refetch()}>
                  {homeCopy[lang].retry}
                </button>
                {requestLink}
              </Notice>
            ) : providers.length > 0 ? (
              <ul className="m-0 grid list-none gap-5 p-0 md:grid-cols-2">
                {providers.map((provider) => {
                  const initials = provider.displayName
                    .split(' ')
                    .map((n) => n[0])
                    .join('')
                    .toUpperCase()
                    .slice(0, 2);
                  const services = provider.categoriesServed ?? [];
                  const served = provider.areasServed ?? [];
                  const badges = PROVIDER_BADGES.filter((b) => provider.badges?.[b.key]);

                  return (
                    <li key={provider.id} className={`${CARD} relative flex min-w-0 flex-col p-5 sm:p-7`}>
                      <div className="flex items-start gap-4">
                        <Avatar className={`h-14 w-14 bg-hasi-light-aqua ${TILE}`}>
                          {provider.logoUrl && <AvatarImage src={provider.logoUrl} alt="" className="object-cover" />}
                          <AvatarFallback aria-hidden="true" className="rounded-none bg-hasi-light-aqua font-display text-[18px] font-bold text-hasi-aqua-ink">
                            {initials}
                          </AvatarFallback>
                        </Avatar>
                        <div className="min-w-0 flex-1">
                          <h3 className={`${H3} break-words`}>{provider.displayName}</h3>
                          {provider.averageRating ? (
                            <p className="mt-1.5 flex flex-wrap items-center gap-x-1.5 text-[15px] text-[#3E546A]">
                              <Star aria-hidden="true" className="h-4 w-4 fill-hasi-warm-yellow text-hasi-warm-yellow" />
                              <span className="sr-only">{c.rating}</span>
                              <span className="font-semibold text-hasi-navy">{provider.averageRating.toFixed(1)}</span>
                              <span>
                                ({provider.reviewCount} {provider.reviewCount === 1 ? c.review : t('providerProfile.reviews')})
                              </span>
                            </p>
                          ) : (
                            <p className="mt-2 inline-flex min-h-7 items-center rounded-full bg-hasi-light-aqua px-3 text-[13px] font-semibold text-hasi-aqua-ink">
                              {t('providers.newProvider')}
                            </p>
                          )}
                        </div>
                      </div>

                      {provider.bio && <p className={`${TEXT} mt-4 line-clamp-2 break-words`}>{provider.bio}</p>}

                      {(services.length > 0 || served.length > 0) && (
                        <dl className={`${TEXT} m-0 mt-4 grid gap-2`}>
                          {services.length > 0 && (
                            <div className="flex items-start gap-2.5">
                              <Wrench aria-hidden="true" className="mt-[3px] h-4 w-4 flex-none text-hasi-aqua-ink" />
                              <dt className="sr-only">{c.services}</dt>
                              <dd className="m-0 min-w-0 font-medium text-hasi-navy">
                                {services.slice(0, 3).map((s) => (lang === 'es' ? s.nameEs : s.name)).join(', ')}
                                {services.length > 3 && ` +${services.length - 3}`}
                              </dd>
                            </div>
                          )}
                          {served.length > 0 && (
                            <div className="flex items-start gap-2.5">
                              <MapPin aria-hidden="true" className="mt-[3px] h-4 w-4 flex-none text-hasi-aqua-ink" />
                              <dt className="sr-only">{c.areas}</dt>
                              <dd className="m-0 min-w-0">
                                {served.slice(0, 3).map((a) => (lang === 'es' ? a.nameEs : a.name)).join(', ')}
                                {served.length > 3 && ` +${served.length - 3}`}
                              </dd>
                            </div>
                          )}
                        </dl>
                      )}

                      {badges.length > 0 && (
                        <ul className="m-0 mt-4 flex list-none flex-wrap gap-x-4 gap-y-1.5 p-0">
                          {badges.map(({ key, icon: Icon }) => (
                            <li key={key} title={badgeCopy[lang][key][1]} className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-hasi-navy">
                              <Icon aria-hidden="true" className="h-4 w-4 flex-none text-hasi-aqua-ink" />
                              {badgeCopy[lang][key][0]}
                            </li>
                          ))}
                        </ul>
                      )}

                      {/* The one link: its hit area is the whole card. */}
                      <div className="mt-auto pt-5">
                        <Link
                          href={`/providers/${provider.id}`}
                          aria-label={`${t('providers.viewProfile')}: ${provider.displayName}`}
                          className={`${BTN_QUIET} after:absolute after:inset-0 after:rounded-[22px_22px_22px_6px]`}
                        >
                          {t('providers.viewProfile')}
                          <ArrowRight aria-hidden="true" className="h-4 w-4" />
                        </Link>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : filtered ? (
              <Notice icon={SearchX} title={c.noMatchTitle} text={c.noMatchText}>
                <button type="button" className="btn btn-navy" onClick={clearFilters}>{c.clear}</button>
                {requestLink}
              </Notice>
            ) : (
              <Notice icon={Users} title={c.noneTitle} text={c.noneText}>
                <Link className="btn btn-navy" href="/request">
                  {c.postRequest}
                  <ArrowRight aria-hidden="true" className="h-5 w-5" />
                </Link>
              </Notice>
            )}
          </div>

          {/* For the pros reading this page */}
          <p className="mt-10 flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-[#d5d2c5] pt-5 text-[16px] font-medium text-hasi-navy md:mt-12">
            {homeCopy[lang].join}
            <Link className="text-link" href="/apply">
              {homeCopy[lang].apply}
              <ArrowRight aria-hidden="true" className="h-5 w-5" />
            </Link>
          </p>
        </div>
      </section>

      <RequestClose />
    </PublicPage>
  );
}

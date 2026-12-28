import { useState } from 'react';
import { Link } from 'wouter';
import { useI18n } from '@/contexts/i18n-context';
import { useListCategories } from '@workspace/api-client-react';
import { PageHead } from '@/components/PageHead';
import { ArrowRight, CircleAlert, Search, SearchX } from 'lucide-react';
import { categoryDescription } from '@/lib/service-categories';
import { BTN_QUIET, CARD } from '@/components/customer/coast';
import { H3, ICON_TILE, PageBand, PublicPage, RequestClose, SECTION, WRAP } from '@/components/island/page';
import { tileIcon } from '@/components/island/service-tiles';
import { homeCopy } from '@/components/island/home-copy';

const COPY = {
  en: { error: 'We could not load the services.', clear: 'Show all services', none: 'Nothing matches', closeNote: 'Not sure which one fits? Describe the job and we route it for you.' },
  es: { error: 'No pudimos cargar los servicios.', clear: 'Ver todos los servicios', none: 'No hay coincidencias', closeNote: '¿No sabes cuál elegir? Describe el trabajo y lo dirigimos por ti.' },
} as const;

export default function ServicesPage() {
  const { t, lang } = useI18n();
  const c = COPY[lang];
  const { data: categories, isLoading, isError, refetch } = useListCategories();
  const [search, setSearch] = useState('');

  const filteredCategories = categories?.filter((cat) => {
    // Name or what it covers ("painting" finds Handyman & Maintenance).
    const name = `${lang === 'es' ? cat.nameEs : cat.name} ${categoryDescription(cat.id, lang) ?? ''}`;
    return name.toLowerCase().includes(search.trim().toLowerCase());
  });

  return (
    <PublicPage>
      <PageHead
        title="Browse Maintenance Services in Aruba | Hasi Aruba"
        description="Browse maintenance service categories available in Aruba. Submit a request and connect with local professionals."
        canonical="https://hasiaruba.com/services"
      />
      <PageBand title={t('nav.services')} lede={t('services.subtitle')}>
        <div className="relative mt-7 max-w-[460px]">
          <Search aria-hidden="true" className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-[#3E546A]" />
          <input
            type="search"
            aria-label={t('services.searchPlaceholder')}
            placeholder={t('services.searchPlaceholder')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="block h-[54px] w-full rounded-[16px_16px_16px_5px] border-0 bg-white pl-12 pr-4 text-[17px] text-hasi-navy placeholder:text-[#5C7084]"
          />
        </div>
      </PageBand>

      <section className={SECTION}>
        <div className={WRAP}>
          {isLoading ? (
            <div role="status" className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              <span className="sr-only">{homeCopy[lang].loading}</span>
              {Array.from({ length: 6 }).map((_, i) => (
                <span key={i} aria-hidden="true" className="h-[230px] animate-pulse rounded-[22px_22px_22px_6px] bg-[#E9E2D4] motion-reduce:animate-none" />
              ))}
            </div>
          ) : isError ? (
            <div role="alert" className={`${CARD} flex flex-col items-center gap-4 p-10 text-center`}>
              <CircleAlert aria-hidden="true" className="h-8 w-8 text-[#B42318]" />
              <p className="text-[17px] font-semibold text-hasi-navy">{c.error}</p>
              <button type="button" onClick={() => refetch()} className={`${BTN_QUIET} px-5`}>{homeCopy[lang].retry}</button>
            </div>
          ) : filteredCategories && filteredCategories.length > 0 ? (
            <ul className="m-0 grid list-none gap-5 p-0 sm:grid-cols-2 lg:grid-cols-3">
              {filteredCategories.map((category) => {
                const Icon = tileIcon(category.id);
                return (
                  <li key={category.id} className="flex">
                    <Link
                      href={category.slug === 'plumbing' ? '/services/plumbing' : `/request?category=${category.id}`}
                      data-testid={`link-service-category-${category.slug}`}
                      className={`${CARD} group flex w-full flex-col p-6 transition-[box-shadow,transform] duration-200 hover:-translate-y-0.5 hover:shadow-[0_1px_0_var(--hasi-line),0_14px_30px_rgba(6,43,79,0.12)] motion-reduce:transform-none`}
                    >
                      <span className={ICON_TILE}><Icon aria-hidden="true" className="h-6 w-6" /></span>
                      <h2 className={`${H3} mt-4`}>{lang === 'es' ? category.nameEs : category.name}</h2>
                      <p className="mt-1.5 text-[16px] leading-[1.5] text-[#3E546A]" data-testid={`text-category-description-${category.slug}`}>
                        {categoryDescription(category.id, lang) ?? `${category.subcategories?.length || 0} ${t('services.subcategories')}`}
                      </p>

                      {category.subcategories && category.subcategories.length > 0 && (
                        <ul className="m-0 mt-4 grid list-none gap-1.5 p-0">
                          {category.subcategories.slice(0, 4).map((sub) => (
                            <li key={sub.id} className="flex items-center gap-2.5 text-[15px] leading-[1.4] text-[#3E546A]">
                              <span aria-hidden="true" className="h-1.5 w-1.5 flex-none rounded-full bg-hasi-turquoise" />
                              {lang === 'es' ? sub.nameEs : sub.name}
                            </li>
                          ))}
                          {category.subcategories.length > 4 && (
                            <li className="pl-4 text-[15px] text-[#3E546A]">
                              + {category.subcategories.length - 4} {t('services.more')}
                            </li>
                          )}
                        </ul>
                      )}

                      <span className="mt-auto flex items-center gap-2 pt-5 text-[16px] font-bold text-hasi-aqua-ink">
                        {t('services.requestThis')}
                        <ArrowRight aria-hidden="true" className="h-[18px] w-[18px] transition-transform duration-200 group-hover:translate-x-1 motion-reduce:transform-none" />
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className={`${CARD} flex flex-col items-center gap-3 p-10 text-center`}>
              <span className={ICON_TILE}><SearchX aria-hidden="true" className="h-6 w-6" /></span>
              <p className="font-display text-[21px] font-[650] tracking-[-0.02em] text-hasi-navy">{c.none}</p>
              <p className="text-[16px] text-[#3E546A]">{t('common.noResults')}</p>
              {search && (
                <button type="button" onClick={() => setSearch('')} className={`${BTN_QUIET} mt-2 px-5`}>{c.clear}</button>
              )}
            </div>
          )}
        </div>
      </section>

      <RequestClose note={c.closeNote} />
    </PublicPage>
  );
}

import { useState } from 'react';
import { Link } from 'wouter';
import { useI18n } from '@/contexts/i18n-context';
import { useListCategories } from '@workspace/api-client-react';
import { PageHead } from '@/components/PageHead';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Search, ArrowRight } from 'lucide-react';
import { categoryDescription } from '@/lib/service-categories';

export default function ServicesPage() {
  const { t, lang } = useI18n();
  const { data: categories, isLoading } = useListCategories();
  const [search, setSearch] = useState('');

  const filteredCategories = categories?.filter((cat) => {
    // Name or what it covers ("painting" finds Handyman & Maintenance).
    const name = `${lang === 'es' ? cat.nameEs : cat.name} ${categoryDescription(cat.id, lang) ?? ''}`;
    return name.toLowerCase().includes(search.trim().toLowerCase());
  });

  return (
    <div className="min-h-screen flex flex-col" style={{ background: '#FCFBF8' }}>
      <PageHead
        title="Browse Maintenance Services in Aruba | Hasi Aruba"
        description="Browse maintenance service categories available in Aruba. Submit a request and connect with local professionals."
        canonical="https://hasiaruba.com/services"
      />
      <Header />
      <main className="flex-1">
        {/* Page header */}
        <div style={{ background: 'linear-gradient(135deg, #F6F1E8 0%, #EAF9F7 100%)' }} className="py-14 sm:py-20">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-6xl">
            <h1 className="font-display text-4xl sm:text-5xl font-bold mb-3" style={{ color: '#062B4F' }}>
              {t('nav.services')}
            </h1>
            <p className="text-base mb-8" style={{ color: '#60758A' }}>
              {t('services.subtitle')}
            </p>
            <div className="relative max-w-md">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4" style={{ color: '#60758A' }} />
              <Input
                placeholder={t('services.searchPlaceholder')}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-10 bg-white"
                style={{ borderColor: 'rgba(6,43,79,0.15)' }}
              />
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
                  style={{ background: 'rgba(6,43,79,0.06)', height: 140 }}
                />
              ))}
            </div>
          ) : filteredCategories && filteredCategories.length > 0 ? (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
              {filteredCategories.map((category) => (
                <Link
                  key={category.id}
                  href={category.slug === 'plumbing' ? '/services/plumbing' : `/request?category=${category.id}`}
                  data-testid={`link-service-category-${category.slug}`}
                >
                  <div
                    className="group rounded-2xl p-6 cursor-pointer transition-all hover:shadow-md hover:-translate-y-0.5 h-full flex flex-col"
                    style={{ background: 'white', border: '1.5px solid rgba(6,43,79,0.08)' }}
                  >
                    <h3 className="font-display font-bold text-lg mb-1" style={{ color: '#062B4F' }}>
                      {lang === 'es' ? category.nameEs : category.name}
                    </h3>
                    <p className="text-sm mb-4" style={{ color: '#60758A' }} data-testid={`text-category-description-${category.slug}`}>
                      {categoryDescription(category.id, lang) ?? `${category.subcategories?.length || 0} ${t('services.subcategories')}`}
                    </p>

                    {category.subcategories && category.subcategories.length > 0 && (
                      <ul className="space-y-1.5 flex-1 mb-4">
                        {category.subcategories.slice(0, 4).map((sub) => (
                          <li key={sub.id} className="flex items-center gap-2 text-xs" style={{ color: '#60758A' }}>
                            <span className="w-1 h-1 rounded-full flex-shrink-0" style={{ background: '#10A6A6' }} />
                            {lang === 'es' ? sub.nameEs : sub.name}
                          </li>
                        ))}
                        {category.subcategories.length > 4 && (
                          <li className="text-xs italic" style={{ color: '#60758A' }}>
                            + {category.subcategories.length - 4} {t('services.more')}
                          </li>
                        )}
                      </ul>
                    )}

                    <div className="flex items-center gap-1.5 mt-auto" style={{ color: '#10A6A6' }}>
                      <span className="text-xs font-semibold">{t('services.requestThis')}</span>
                      <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-1" />
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          ) : (
            <div
              className="rounded-2xl p-12 text-center"
              style={{ background: 'white', border: '1.5px solid rgba(6,43,79,0.08)' }}
            >
              <p style={{ color: '#60758A' }}>{t('common.noResults')}</p>
            </div>
          )}
        </div>
      </main>
      <Footer />
    </div>
  );
}

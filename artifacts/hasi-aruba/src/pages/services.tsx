import { useState } from 'react';
import { Link } from 'wouter';
import { useI18n } from '@/contexts/i18n-context';
import { useListCategories } from '@workspace/api-client-react';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Search } from 'lucide-react';

export default function ServicesPage() {
  const { t, lang } = useI18n();
  const { data: categories, isLoading } = useListCategories();
  const [search, setSearch] = useState('');

  const filteredCategories = categories?.filter((cat) => {
    const name = lang === 'es' ? cat.nameEs : cat.name;
    return name.toLowerCase().includes(search.toLowerCase());
  });

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Header />
      <main className="flex-1 py-12 sm:py-20">
        <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-6xl">
          <div className="mb-8">
            <h1 className="font-display text-4xl sm:text-5xl font-bold mb-4">{t('nav.services')}</h1>
            <p className="text-lg text-muted-foreground mb-6">
              Browse all available service categories
            </p>
            <div className="relative max-w-md">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Search services..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="pl-10"
              />
            </div>
          </div>

          {isLoading ? (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
              {Array.from({ length: 6 }).map((_, i) => (
                <Card key={i} className="animate-pulse">
                  <CardHeader>
                    <div className="h-6 bg-muted rounded w-3/4 mb-2"></div>
                    <div className="h-4 bg-muted rounded w-1/2"></div>
                  </CardHeader>
                  <CardContent>
                    <div className="space-y-2">
                      <div className="h-3 bg-muted rounded"></div>
                      <div className="h-3 bg-muted rounded w-5/6"></div>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          ) : filteredCategories && filteredCategories.length > 0 ? (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
              {filteredCategories.map((category) => (
                <Card key={category.id} className="hover:shadow-md transition-shadow">
                  <CardHeader>
                    <CardTitle>{lang === 'es' ? category.nameEs : category.name}</CardTitle>
                    <p className="text-sm text-muted-foreground">
                      {category.subcategories?.length || 0} subcategories
                    </p>
                  </CardHeader>
                  {category.subcategories && category.subcategories.length > 0 && (
                    <CardContent>
                      <ul className="space-y-2 text-sm">
                        {category.subcategories.slice(0, 5).map((sub) => (
                          <li key={sub.id} className="text-muted-foreground">
                            • {lang === 'es' ? sub.nameEs : sub.name}
                          </li>
                        ))}
                        {category.subcategories.length > 5 && (
                          <li className="text-muted-foreground italic">
                            + {category.subcategories.length - 5} more
                          </li>
                        )}
                      </ul>
                    </CardContent>
                  )}
                </Card>
              ))}
            </div>
          ) : (
            <Card>
              <CardContent className="p-12 text-center">
                <p className="text-muted-foreground">{t('common.noResults')}</p>
              </CardContent>
            </Card>
          )}
        </div>
      </main>
      <Footer />
    </div>
  );
}

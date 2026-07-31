import { Link } from 'wouter';
import { useI18n } from '@/contexts/i18n-context';
import { useListCategories } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { ArrowRight, CheckCircle2, Users, FileText, Calendar, Star, MessageSquare } from 'lucide-react';

export default function LandingPage() {
  const { t, lang } = useI18n();
  const { data: categories, isLoading } = useListCategories();

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Header />

      <main className="flex-1">
        {/* Hero Section */}
        <section className="relative overflow-hidden border-b bg-gradient-to-br from-background via-background to-secondary/5">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 py-20 sm:py-28 lg:py-36">
            <div className="max-w-3xl mx-auto text-center">
              <h1 className="font-display text-4xl sm:text-5xl lg:text-6xl font-bold tracking-tight mb-6 animate-in fade-in slide-in-from-bottom-4 duration-700">
                {t('landing.hero.title')}
              </h1>
              <p className="text-lg sm:text-xl text-muted-foreground mb-10 animate-in fade-in slide-in-from-bottom-4 duration-700 delay-100 leading-relaxed">
                {t('landing.hero.subtitle')}
              </p>
              <div className="flex flex-col sm:flex-row gap-4 justify-center animate-in fade-in slide-in-from-bottom-4 duration-700 delay-200">
                <Link href="/request">
                  <Button size="lg" className="w-full sm:w-auto gap-2 text-base h-12 px-8">
                    {t('cta.requestService')}
                    <ArrowRight className="h-5 w-5" />
                  </Button>
                </Link>
                <Link href="/apply">
                  <Button size="lg" variant="outline" className="w-full sm:w-auto text-base h-12 px-8">
                    {t('cta.applyProvider')}
                  </Button>
                </Link>
              </div>
            </div>
          </div>
        </section>

        {/* How It Works */}
        <section className="py-20 sm:py-28 border-b">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8">
            <h2 className="font-display text-3xl sm:text-4xl font-bold text-center mb-16">
              {t('nav.howItWorks')}
            </h2>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-8 lg:gap-12 max-w-5xl mx-auto">
              <div className="text-center group">
                <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-primary/10 mb-6 group-hover:bg-primary/20 transition-colors">
                  <FileText className="h-8 w-8 text-primary" />
                </div>
                <div className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-primary text-primary-foreground font-bold text-sm mb-4">
                  1
                </div>
                <h3 className="font-display text-xl font-semibold mb-3">{t('landing.step1.title')}</h3>
                <p className="text-muted-foreground leading-relaxed">{t('landing.step1.text')}</p>
              </div>

              <div className="text-center group">
                <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-secondary/10 mb-6 group-hover:bg-secondary/20 transition-colors">
                  <MessageSquare className="h-8 w-8 text-secondary" />
                </div>
                <div className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-primary text-primary-foreground font-bold text-sm mb-4">
                  2
                </div>
                <h3 className="font-display text-xl font-semibold mb-3">{t('landing.step2.title')}</h3>
                <p className="text-muted-foreground leading-relaxed">{t('landing.step2.text')}</p>
              </div>

              <div className="text-center group">
                <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-accent/10 mb-6 group-hover:bg-accent/20 transition-colors">
                  <CheckCircle2 className="h-8 w-8 text-accent" />
                </div>
                <div className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-primary text-primary-foreground font-bold text-sm mb-4">
                  3
                </div>
                <h3 className="font-display text-xl font-semibold mb-3">{t('landing.step3.title')}</h3>
                <p className="text-muted-foreground leading-relaxed">{t('landing.step3.text')}</p>
              </div>
            </div>
          </div>
        </section>

        {/* Service Categories */}
        <section className="py-20 sm:py-28 bg-muted/30 border-b">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8">
            <div className="text-center mb-12">
              <h2 className="font-display text-3xl sm:text-4xl font-bold mb-4">{t('nav.services')}</h2>
              <p className="text-lg text-muted-foreground max-w-2xl mx-auto">
                From home repairs to professional services, find qualified providers for any need.
              </p>
            </div>

            {isLoading ? (
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                {Array.from({ length: 8 }).map((_, i) => (
                  <Card key={i} className="animate-pulse">
                    <CardContent className="p-6">
                      <div className="h-4 bg-muted rounded w-3/4 mb-2"></div>
                      <div className="h-3 bg-muted rounded w-1/2"></div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4">
                {categories?.slice(0, 8).map((category) => (
                  <Link key={category.id} href={`/services?category=${category.id}`}>
                    <Card className="hover:shadow-md transition-shadow cursor-pointer h-full">
                      <CardContent className="p-6">
                        <h3 className="font-semibold mb-1">
                          {lang === 'es' ? category.nameEs : category.name}
                        </h3>
                        <p className="text-sm text-muted-foreground">
                          {category.subcategories?.length || 0} options
                        </p>
                      </CardContent>
                    </Card>
                  </Link>
                ))}
              </div>
            )}

            <div className="text-center mt-10">
              <Link href="/services">
                <Button variant="outline" size="lg">
                  View All Services
                </Button>
              </Link>
            </div>
          </div>
        </section>

        {/* Trust Section */}
        <section className="py-20 sm:py-28 border-b">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8">
            <div className="max-w-3xl mx-auto">
              <div className="text-center mb-12">
                <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-accent/10 mb-6">
                  <Users className="h-8 w-8 text-accent" />
                </div>
                <h2 className="font-display text-3xl sm:text-4xl font-bold mb-6">
                  {t('landing.trust.title')}
                </h2>
                <p className="text-lg text-muted-foreground leading-relaxed">
                  {t('landing.trust.text')}
                </p>
              </div>

              <Card className="border-2">
                <CardContent className="p-8">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-8">
                    <div className="text-center">
                      <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-secondary/10 mb-3">
                        <CheckCircle2 className="h-6 w-6 text-secondary" />
                      </div>
                      <div className="font-display text-2xl font-bold mb-1">Verified</div>
                      <div className="text-sm text-muted-foreground">Every provider checked</div>
                    </div>
                    <div className="text-center">
                      <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-primary/10 mb-3">
                        <Star className="h-6 w-6 text-primary" />
                      </div>
                      <div className="font-display text-2xl font-bold mb-1">Transparent</div>
                      <div className="text-sm text-muted-foreground">Real reviews only</div>
                    </div>
                    <div className="text-center">
                      <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-accent/10 mb-3">
                        <Calendar className="h-6 w-6 text-accent" />
                      </div>
                      <div className="font-display text-2xl font-bold mb-1">Local</div>
                      <div className="text-sm text-muted-foreground">Aruba professionals</div>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>
          </div>
        </section>

        {/* Reviews Section */}
        <section className="py-20 sm:py-28 bg-muted/30">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8">
            <h2 className="font-display text-3xl sm:text-4xl font-bold text-center mb-6">
              {t('landing.reviews.title')}
            </h2>
            <div className="max-w-2xl mx-auto">
              <Card className="border-2 border-dashed">
                <CardContent className="p-12 text-center">
                  <Star className="h-12 w-12 text-muted-foreground mx-auto mb-4 opacity-40" />
                  <p className="text-muted-foreground">
                    {t('landing.reviews.empty')}
                  </p>
                </CardContent>
              </Card>
            </div>
          </div>
        </section>

        {/* CTA Section */}
        <section className="py-20 sm:py-28 border-t">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8">
            <div className="max-w-3xl mx-auto text-center">
              <h2 className="font-display text-3xl sm:text-4xl font-bold mb-6">
                Ready to get started?
              </h2>
              <p className="text-lg text-muted-foreground mb-10">
                Submit your request in minutes. No account required.
              </p>
              <Link href="/request">
                <Button size="lg" className="gap-2 text-base h-12 px-8">
                  {t('cta.requestService')}
                  <ArrowRight className="h-5 w-5" />
                </Button>
              </Link>
            </div>
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
}

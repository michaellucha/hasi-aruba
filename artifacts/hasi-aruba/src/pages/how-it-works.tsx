import { Link } from 'wouter';
import { useI18n } from '@/contexts/i18n-context';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { FileText, MessageSquare, CheckCircle2, ArrowRight } from 'lucide-react';

export default function HowItWorksPage() {
  const { t } = useI18n();

  const steps = [
    {
      number: 1,
      icon: FileText,
      title: t('landing.step1.title'),
      description: t('landing.step1.text'),
      details:
        'Fill out our simple request form with details about the service you need. Include photos if helpful. No account required.',
    },
    {
      number: 2,
      icon: MessageSquare,
      title: t('landing.step2.title'),
      description: t('landing.step2.text'),
      details:
        'We match your request with qualified providers in your area. They compete to offer you the best value and service.',
    },
    {
      number: 3,
      icon: CheckCircle2,
      title: t('landing.step3.title'),
      description: t('landing.step3.text'),
      details:
        'Compare quotes, check provider profiles and reviews, then choose the best fit. We facilitate the connection.',
    },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Header />
      <main className="flex-1">
        <section className="py-20 sm:py-28 border-b">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-5xl">
            <div className="text-center mb-16">
              <h1 className="font-display text-4xl sm:text-5xl font-bold mb-6">
                {t('nav.howItWorks')}
              </h1>
              <p className="text-lg text-muted-foreground max-w-2xl mx-auto">
                Getting the service you need is simple. Submit one request and let qualified providers come to you.
              </p>
            </div>

            <div className="space-y-12">
              {steps.map((step) => {
                const Icon = step.icon;
                return (
                  <Card key={step.number} className="border-2">
                    <CardContent className="p-8 sm:p-12">
                      <div className="flex flex-col md:flex-row gap-6">
                        <div className="flex-shrink-0">
                          <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-primary/10 mb-4">
                            <Icon className="h-8 w-8 text-primary" />
                          </div>
                          <div className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-primary text-primary-foreground font-bold">
                            {step.number}
                          </div>
                        </div>
                        <div className="flex-1">
                          <h2 className="font-display text-2xl font-bold mb-3">{step.title}</h2>
                          <p className="text-muted-foreground text-lg mb-4">{step.description}</p>
                          <p className="text-muted-foreground">{step.details}</p>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>

            <div className="mt-16 text-center">
              <Link href="/request">
                <Button size="lg" className="gap-2">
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

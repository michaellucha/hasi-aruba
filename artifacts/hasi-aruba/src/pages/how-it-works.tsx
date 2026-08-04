import { Link } from 'wouter';
import { useI18n } from '@/contexts/i18n-context';
import { PageHead } from '@/components/PageHead';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { Button } from '@/components/ui/button';
import { FileText, MessageSquare, CheckCircle2, ArrowRight, HelpCircle } from 'lucide-react';

export default function HowItWorksPage() {
  const { t } = useI18n();

  const steps = [
    {
      number: 1,
      icon: FileText,
      title: t('landing.step1.title'),
      description: t('landing.step1.text'),
      details: t('howItWorks.step1.details'),
      color: '#10A6A6',
      bg: '#EAF9F7',
    },
    {
      number: 2,
      icon: MessageSquare,
      title: t('landing.step2.title'),
      description: t('landing.step2.text'),
      details: t('howItWorks.step2.details'),
      color: '#084C74',
      bg: '#EAF9F7',
    },
    {
      number: 3,
      icon: CheckCircle2,
      title: t('landing.step3.title'),
      description: t('landing.step3.text'),
      details: t('howItWorks.step3.details'),
      color: '#FFB51B',
      bg: '#FFF8E7',
    },
  ];

  const faqs = [
    { q: t('howItWorks.faq.q1'), a: t('howItWorks.faq.a1') },
    { q: t('howItWorks.faq.q2'), a: t('howItWorks.faq.a2') },
    { q: t('howItWorks.faq.q3'), a: t('howItWorks.faq.a3') },
    { q: t('howItWorks.faq.q4'), a: t('howItWorks.faq.a4') },
  ];

  return (
    <div className="min-h-screen flex flex-col" style={{ background: '#FCFBF8' }}>
      <PageHead
        title="How Hasi Aruba Works | Maintenance Requests in Aruba"
        description="See how to submit a maintenance request, receive responses from local professionals, and choose the right provider for your job."
        canonical="https://hasiaruba.com/how-it-works"
      />
      <Header />
      <main className="flex-1">
        {/* Hero */}
        <section style={{ background: 'linear-gradient(135deg, #F6F1E8 0%, #EAF9F7 100%)' }} className="py-16 sm:py-24">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-4xl text-center">
            <h1 className="font-display text-4xl sm:text-5xl font-bold mb-4" style={{ color: '#062B4F' }}>
              {t('nav.howItWorks')}
            </h1>
            <p className="text-lg max-w-2xl mx-auto" style={{ color: '#60758A' }}>
              {t('howItWorks.subtitle')}
            </p>
          </div>
        </section>

        {/* Steps */}
        <section className="py-16 sm:py-24">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-4xl">
            <div className="space-y-6">
              {steps.map((step, idx) => {
                const Icon = step.icon;
                return (
                  <div key={step.number} className="relative">
                    <div
                      className="rounded-2xl p-8 sm:p-10"
                      style={{ background: 'white', border: '1.5px solid rgba(6,43,79,0.08)' }}
                    >
                      <div className="flex flex-col sm:flex-row gap-6">
                        <div className="flex-shrink-0 flex flex-col items-center sm:items-start gap-3">
                          <div
                            className="w-14 h-14 rounded-2xl flex items-center justify-center"
                            style={{ background: step.bg }}
                          >
                            <Icon className="h-7 w-7" style={{ color: step.color }} />
                          </div>
                          <div
                            className="w-9 h-9 rounded-full flex items-center justify-center text-sm font-bold text-white"
                            style={{ background: '#062B4F' }}
                          >
                            {step.number}
                          </div>
                        </div>
                        <div className="flex-1">
                          <h2 className="font-display text-2xl font-bold mb-2" style={{ color: '#062B4F' }}>
                            {step.title}
                          </h2>
                          <p className="text-base mb-3" style={{ color: '#10A6A6', fontWeight: 500 }}>
                            {step.description}
                          </p>
                          <p className="text-sm leading-relaxed" style={{ color: '#60758A' }}>
                            {step.details}
                          </p>
                        </div>
                      </div>
                    </div>

                    {/* Connector */}
                    {idx < steps.length - 1 && (
                      <div className="flex justify-center my-2">
                        <div className="w-px h-6" style={{ background: 'linear-gradient(to bottom, #10A6A6, #EAF9F7)' }} />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="text-center mt-14">
              <Link href="/request">
                <Button
                  size="lg"
                  className="gap-2 h-12 px-8 font-semibold shadow-md"
                  style={{ background: '#10A6A6' }}
                >
                  {t('cta.requestService')}
                  <ArrowRight className="h-5 w-5" />
                </Button>
              </Link>
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section style={{ background: '#F6F1E8' }} className="py-16 sm:py-24">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-3xl">
            <div className="flex items-center gap-3 mb-10">
              <HelpCircle className="h-6 w-6" style={{ color: '#10A6A6' }} />
              <h2 className="font-display text-2xl sm:text-3xl font-bold" style={{ color: '#062B4F' }}>
                {t('howItWorks.faq.title')}
              </h2>
            </div>
            <div className="space-y-4">
              {faqs.map((faq, i) => (
                <div
                  key={i}
                  className="rounded-2xl p-6"
                  style={{ background: 'white', border: '1.5px solid rgba(6,43,79,0.08)' }}
                >
                  <h3 className="font-semibold mb-2" style={{ color: '#062B4F' }}>{faq.q}</h3>
                  <p className="text-sm leading-relaxed" style={{ color: '#60758A' }}>{faq.a}</p>
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}

import { Link } from 'wouter';
import { useI18n } from '@/contexts/i18n-context';
import { PageHead } from '@/components/PageHead';
import {
  PublicPage, PageBand, RequestClose, SectionHead, Steps, Faq, WRAP, SECTION, H2, H3, LINK_PILL,
} from '@/components/island/page';
import { ArrowRight, ArrowUpRight } from 'lucide-react';

const HOW_TO_SCHEMA = {
  '@context': 'https://schema.org',
  '@type': 'HowTo',
  name: 'How to submit a maintenance request on Hasi Aruba',
  description: 'Submit a maintenance request, receive responses from local professionals in Aruba, and choose the right provider.',
  step: [
    {
      '@type': 'HowToStep',
      position: 1,
      name: 'Submit a request',
      text: 'Describe your maintenance job, preferred timeframe, and budget range. Your contact details stay private.',
    },
    {
      '@type': 'HowToStep',
      position: 2,
      name: 'Providers respond',
      text: 'Local maintenance professionals on Hasi Aruba review your request and respond with a quote or inspection offer.',
    },
    {
      '@type': 'HowToStep',
      position: 3,
      name: 'You choose',
      text: 'Compare provider responses and select the one that fits your needs. You then talk through Hasi; your phone number is never shared.',
    },
  ],
};

const SERVICE_LINKS = [
  '/maintenance-aruba',
  '/handyman-aruba',
  '/ac-repair-aruba',
  '/services/plumbing',
  '/electrical-services-aruba',
  '/property-maintenance-aruba',
];

// Text this page does not get from the shared `t()` keys. `links` follows SERVICE_LINKS.
const COPY = {
  en: {
    eyebrow: 'Home repairs and services in Aruba',
    stepsTitle: 'From request to repair',
    explore: 'Explore services',
    links: [
      'Maintenance Services in Aruba',
      'Handyman in Aruba',
      'AC Repair',
      'Plumbing',
      'Electrical Services',
      'Property Maintenance',
    ],
  },
  es: {
    eyebrow: 'Servicios y reparaciones del hogar en Aruba',
    stepsTitle: 'De la solicitud a la reparación',
    explore: 'Explora los servicios',
    links: [
      'Servicios de mantenimiento en Aruba',
      'Reparaciones generales en Aruba',
      'Reparación de aire acondicionado',
      'Plomería',
      'Servicios eléctricos',
      'Mantenimiento de propiedades',
    ],
  },
};

/** A pill link on a light background (the band has its own, `chips`). */

export default function HowItWorksPage() {
  const { t, lang } = useI18n();
  const c = COPY[lang === 'es' ? 'es' : 'en'];

  const steps = [
    { title: t('landing.step1.title'), description: t('landing.step1.text'), details: t('howItWorks.step1.details') },
    { title: t('landing.step2.title'), description: t('landing.step2.text'), details: t('howItWorks.step2.details') },
    { title: t('landing.step3.title'), description: t('landing.step3.text'), details: t('howItWorks.step3.details') },
  ];

  const faqs = [
    { q: t('howItWorks.faq.q1'), a: t('howItWorks.faq.a1') },
    { q: t('howItWorks.faq.q2'), a: t('howItWorks.faq.a2') },
    { q: t('howItWorks.faq.q3'), a: t('howItWorks.faq.a3') },
    { q: t('howItWorks.faq.q4'), a: t('howItWorks.faq.a4') },
  ];

  return (
    <PublicPage>
      <PageHead
        title="How Hasi Aruba Works | Submit a Maintenance Request in Aruba"
        description="See how to submit a maintenance request, receive responses from local professionals, and choose the right provider for your job."
        canonical="https://hasiaruba.com/how-it-works"
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(HOW_TO_SCHEMA) }}
      />
      <PageBand eyebrow={c.eyebrow} title={t('nav.howItWorks')} lede={t('howItWorks.subtitle')}>
        <div className="actions">
          <Link className="btn btn-yellow" href="/request">
            {t('cta.requestService')}
            <ArrowRight aria-hidden="true" className="h-5 w-5" />
          </Link>
        </div>
      </PageBand>

      {/* Steps */}
      <section className={SECTION}>
        <div className={WRAP}>
          <SectionHead title={c.stepsTitle} />
          <Steps
            items={steps.map((step) => ({
              title: step.title,
              text: (
                <>
                  <span className="block font-semibold text-hasi-navy">{step.description}</span>
                  <span className="mt-2 block">{step.details}</span>
                </>
              ),
            }))}
          />
        </div>
      </section>

      {/* FAQ */}
      <section className={`${SECTION} bg-hasi-off-white`}>
        <div className={`${WRAP} grid gap-x-14 gap-y-7 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]`}>
          <h2 className={H2}>{t('howItWorks.faq.title')}</h2>
          <Faq items={faqs} />
        </div>
      </section>

      {/* Related service pages */}
      <section className="py-10 md:py-14">
        <div className={WRAP}>
          <h2 className={H3}>{c.explore}</h2>
          <ul className="m-0 mt-4 flex list-none flex-wrap gap-2 p-0">
            {SERVICE_LINKS.map((href, i) => (
              <li key={href}>
                <Link className={LINK_PILL} href={href}>
                  {c.links[i]}
                  <ArrowUpRight aria-hidden="true" className="h-4 w-4 flex-none text-hasi-aqua-ink" />
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <RequestClose />
    </PublicPage>
  );
}

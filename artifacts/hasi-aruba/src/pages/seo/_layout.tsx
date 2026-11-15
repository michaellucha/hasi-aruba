/**
 * Shared layout for SEO landing pages.
 * Each service page renders its unique hero, intro, and FAQ,
 * with standard sections (How it works, Areas, Trust, CTA) shared here.
 */
import { Link } from 'wouter';
import { PageHead } from '@/components/PageHead';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { Button } from '@/components/ui/button';
import { ArrowRight, CheckCircle2, FileText, MessageSquare, MapPin, Shield, HelpCircle, ExternalLink } from 'lucide-react';

export interface SeoPageProps {
  // Head
  title: string;
  description: string;
  canonical: string;
  schema: object;
  // Content
  h1: string;
  intro: string;
  commonTitle?: string;
  commonItems: string[];
  /** Optional extra sections rendered between commonItems and FAQ */
  extra?: React.ReactNode;
  faqs: Array<{ q: string; a: string }>;
  relatedLinks: Array<{ href: string; label: string }>;
}

const AREAS = [
  'Noord', 'Palm Beach', 'Oranjestad', 'Santa Cruz', 'Savaneta',
  'Paradera', 'Pos Chiquito', 'San Nicolas', 'Piedra Plat', 'Bubali',
  'Tanki Leendert', 'Dakota', 'Eagle Beach', 'Malmok',
];

const STEPS = [
  {
    icon: FileText,
    n: 1,
    title: 'Submit a request',
    desc: 'Describe your job, preferred timeframe, and budget range. Your contact details remain private.',
    color: '#10A6A6',
    bg: '#EAF9F7',
  },
  {
    icon: MessageSquare,
    n: 2,
    title: 'Providers respond',
    desc: 'Local professionals on Hasi Aruba review your request and send a quote or inspection offer.',
    color: '#084C74',
    bg: '#EAF9F7',
  },
  {
    icon: CheckCircle2,
    n: 3,
    title: 'You choose',
    desc: 'Compare responses and select the provider that fits. You then talk through Hasi; your phone number is never shared.',
    color: '#FFB51B',
    bg: '#FFF8E7',
  },
];

function buildStructuredData(
  schema: object,
  canonical: string,
  h1: string,
  faqs: Array<{ q: string; a: string }>,
) {
  const { '@context': _context, ...entity } = schema as Record<string, unknown>;
  return {
    '@context': 'https://schema.org',
    '@graph': [
      entity,
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://hasiaruba.com/' },
          { '@type': 'ListItem', position: 2, name: 'Services', item: 'https://hasiaruba.com/services' },
          { '@type': 'ListItem', position: 3, name: h1, item: canonical },
        ],
      },
      {
        '@type': 'FAQPage',
        mainEntity: faqs.map((faq) => ({
          '@type': 'Question',
          name: faq.q,
          acceptedAnswer: { '@type': 'Answer', text: faq.a },
        })),
      },
    ],
  };
}

export function SeoPageLayout({
  title, description, canonical, schema,
  h1, intro, commonTitle, commonItems, extra, faqs, relatedLinks,
}: SeoPageProps) {
  const structuredData = buildStructuredData(schema, canonical, h1, faqs);

  return (
    <div className="min-h-screen flex flex-col" style={{ background: '#FCFBF8' }}>
      <PageHead title={title} description={description} canonical={canonical} />
      {/* JSON-LD structured data */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }}
      />
      <Header />
      <main className="flex-1">

        {/* ── Hero ──────────────────────────────────────────────────────── */}
        <section style={{ background: 'linear-gradient(135deg, #F6F1E8 0%, #EAF9F7 100%)' }} className="py-16 sm:py-24">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-4xl">
            <h1 className="font-display text-4xl sm:text-5xl font-bold mb-5" style={{ color: '#062B4F' }}>
              {h1}
            </h1>
            <p className="text-lg max-w-2xl leading-relaxed" style={{ color: '#60758A' }}>
              {intro}
            </p>
            <div className="mt-8">
              <Link href="/request">
                <Button size="lg" className="gap-2 h-12 px-8 font-semibold shadow-md" style={{ background: '#10A6A6' }}>
                  Submit a request
                  <ArrowRight className="h-5 w-5" />
                </Button>
              </Link>
            </div>
          </div>
        </section>

        {/* ── Common jobs / problems ────────────────────────────────────── */}
        <section className="py-14 sm:py-20">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-4xl">
            <h2 className="font-display text-2xl sm:text-3xl font-bold mb-6" style={{ color: '#062B4F' }}>
              {commonTitle ?? 'Common jobs and problems covered'}
            </h2>
            <ul className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {commonItems.map((item) => (
                <li key={item} className="flex items-start gap-3 rounded-xl p-4" style={{ background: 'white', border: '1.5px solid rgba(6,43,79,0.07)' }}>
                  <CheckCircle2 className="h-5 w-5 mt-0.5 flex-shrink-0" style={{ color: '#10A6A6' }} />
                  <span className="text-sm leading-relaxed" style={{ color: '#384B5F' }}>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* ── How it works ─────────────────────────────────────────────── */}
        <section style={{ background: '#F6F1E8' }} className="py-14 sm:py-20">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-4xl">
            <h2 className="font-display text-2xl sm:text-3xl font-bold mb-8 text-center" style={{ color: '#062B4F' }}>
              How Hasi Aruba works
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-6">
              {STEPS.map((s) => {
                const Icon = s.icon;
                return (
                  <div key={s.n} className="rounded-2xl p-6" style={{ background: 'white', border: '1.5px solid rgba(6,43,79,0.07)' }}>
                    <div className="flex items-center gap-3 mb-3">
                      <div className="w-10 h-10 rounded-xl flex items-center justify-center" style={{ background: s.bg }}>
                        <Icon className="h-5 w-5" style={{ color: s.color }} />
                      </div>
                      <span className="text-lg font-bold" style={{ color: '#062B4F' }}>{s.n}</span>
                    </div>
                    <h3 className="font-semibold mb-2" style={{ color: '#062B4F' }}>{s.title}</h3>
                    <p className="text-sm leading-relaxed" style={{ color: '#60758A' }}>{s.desc}</p>
                  </div>
                );
              })}
            </div>

            {/* Quotation and inspection options */}
            <div className="mt-8 rounded-2xl p-6" style={{ background: 'white', border: '1.5px solid rgba(6,43,79,0.07)' }}>
              <h3 className="font-semibold mb-2" style={{ color: '#062B4F' }}>Quotation and inspection options</h3>
              <p className="text-sm leading-relaxed" style={{ color: '#60758A' }}>
                Depending on the job, providers may offer a fixed quote based on your description, or propose a short
                on-site inspection to give an accurate price. You set a budget range when submitting, and providers
                decide whether to respond based on it. No obligation until you accept a quote.
              </p>
            </div>
          </div>
        </section>

        {/* ── Extra sections (page-specific) ───────────────────────────── */}
        {extra}

        {/* ── Areas served ─────────────────────────────────────────────── */}
        <section className="py-14 sm:py-20">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-4xl">
            <div className="flex items-center gap-3 mb-6">
              <MapPin className="h-6 w-6" style={{ color: '#10A6A6' }} />
              <h2 className="font-display text-2xl sm:text-3xl font-bold" style={{ color: '#062B4F' }}>
                Areas served in Aruba
              </h2>
            </div>
            <p className="text-sm mb-5" style={{ color: '#60758A' }}>
              Providers on Hasi Aruba cover all major areas of the island, including:
            </p>
            <div className="flex flex-wrap gap-2">
              {AREAS.map((area) => (
                <span
                  key={area}
                  className="px-3 py-1.5 rounded-full text-sm font-medium"
                  style={{ background: '#EAF9F7', color: '#084C74' }}
                >
                  {area}
                </span>
              ))}
              <span className="px-3 py-1.5 rounded-full text-sm font-medium" style={{ background: '#EAF9F7', color: '#084C74' }}>
                and more
              </span>
            </div>
          </div>
        </section>

        {/* ── Trust / privacy ──────────────────────────────────────────── */}
        <section style={{ background: '#EAF9F7' }} className="py-10 sm:py-14">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-4xl">
            <div className="flex items-start gap-4">
              <div className="w-12 h-12 rounded-xl flex items-center justify-center flex-shrink-0" style={{ background: 'white' }}>
                <Shield className="h-6 w-6" style={{ color: '#10A6A6' }} />
              </div>
              <div>
                <h2 className="font-semibold mb-1" style={{ color: '#062B4F' }}>Your contact details stay private</h2>
                <p className="text-sm leading-relaxed" style={{ color: '#384B5F' }}>
                  When you submit a request, your phone number and email address are not shared with any provider.
                  Only after you review responses and select a provider does Hasi Aruba introduce you. You stay in
                  control throughout the process.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* ── FAQ ──────────────────────────────────────────────────────── */}
        <section style={{ background: '#F6F1E8' }} className="py-14 sm:py-20">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-3xl">
            <div className="flex items-center gap-3 mb-8">
              <HelpCircle className="h-6 w-6" style={{ color: '#10A6A6' }} />
              <h2 className="font-display text-2xl sm:text-3xl font-bold" style={{ color: '#062B4F' }}>
                Frequently asked questions
              </h2>
            </div>
            <div className="space-y-4">
              {faqs.map((faq, i) => (
                <div key={i} className="rounded-2xl p-6" style={{ background: 'white', border: '1.5px solid rgba(6,43,79,0.08)' }}>
                  <h3 className="font-semibold mb-2" style={{ color: '#062B4F' }}>{faq.q}</h3>
                  <p className="text-sm leading-relaxed" style={{ color: '#60758A' }}>{faq.a}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* ── CTA ──────────────────────────────────────────────────────── */}
        <section style={{ background: '#062B4F' }} className="py-14 sm:py-20">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-3xl text-center">
            <h2 className="font-display text-3xl sm:text-4xl font-bold mb-4 text-white">
              Ready to get started?
            </h2>
            <p className="mb-8 text-base" style={{ color: '#A8C4D4' }}>
              Submit a request and receive responses from local professionals in Aruba.
            </p>
            <Link href="/request">
              <Button size="lg" className="gap-2 h-12 px-10 font-semibold text-base" style={{ background: '#10A6A6' }}>
                Submit a request
                <ArrowRight className="h-5 w-5" />
              </Button>
            </Link>
          </div>
        </section>

        {/* ── Related pages ────────────────────────────────────────────── */}
        {relatedLinks.length > 0 && (
          <section className="py-10 sm:py-14">
            <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-4xl">
              <h2 className="font-semibold mb-4 text-sm uppercase tracking-wide" style={{ color: '#60758A' }}>
                Related services
              </h2>
              <div className="flex flex-wrap gap-3">
                {relatedLinks.map((link) => (
                  <Link key={link.href} href={link.href}>
                    <span
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-sm font-medium border transition-colors"
                      style={{ borderColor: 'rgba(6,43,79,0.15)', color: '#062B4F', background: 'white' }}
                    >
                      {link.label}
                      <ExternalLink className="h-3.5 w-3.5" style={{ color: '#10A6A6' }} />
                    </span>
                  </Link>
                ))}
              </div>
            </div>
          </section>
        )}
      </main>
      <Footer />
    </div>
  );
}

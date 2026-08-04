import { Link } from 'wouter';
import { PageHead } from '@/components/PageHead';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { Button } from '@/components/ui/button';
import {
  ArrowRight, Building2, ClipboardList, FileText,
  Users, CheckCircle2, HelpCircle, MessageSquare,
} from 'lucide-react';

const SCHEMA = {
  '@context': 'https://schema.org',
  '@type': 'Service',
  name: 'Hasi Direct — Organized Property Maintenance in Aruba',
  description: 'Hasi Direct is an organized maintenance solution for property management companies in Aruba. Track assignments, invoices, and providers in one platform.',
  provider: {
    '@type': 'Organization',
    name: 'Hasi Aruba',
    url: 'https://hasiaruba.com',
  },
  areaServed: { '@type': 'Place', name: 'Aruba' },
};

const BENEFITS = [
  {
    icon: ClipboardList,
    title: 'Organized assignments',
    desc: 'Create maintenance assignments per property or unit. Track status, provider, and timeline for each job in one place.',
    color: '#10A6A6', bg: '#EAF9F7',
  },
  {
    icon: FileText,
    title: 'Invoice tracking',
    desc: 'Invoices are logged per assignment. Review, approve, and record payments without chasing paperwork.',
    color: '#084C74', bg: '#EAF9F7',
  },
  {
    icon: Users,
    title: 'Provider coordination',
    desc: 'Access the Hasi Aruba provider network. Assign jobs to providers you trust and build a consistent team.',
    color: '#FFB51B', bg: '#FFF8E7',
  },
  {
    icon: Building2,
    title: 'Multi-property support',
    desc: 'Manage maintenance across multiple properties or units without losing track of which job is where.',
    color: '#10A6A6', bg: '#EAF9F7',
  },
];

const FAQS = [
  {
    q: 'What is Hasi Direct?',
    a: 'Hasi Direct is a feature of Hasi Aruba designed for property management companies and rental operators. It provides an organized platform to create maintenance assignments, coordinate providers, and track invoices across multiple properties — all in one place.',
  },
  {
    q: 'Who is Hasi Direct for?',
    a: 'Hasi Direct is designed for property management companies, vacation rental operators, HOAs, and any organization that handles maintenance for multiple properties on an ongoing basis.',
  },
  {
    q: 'How is Hasi Direct different from a standard Hasi Aruba request?',
    a: 'Standard requests are for individual jobs where a customer submits and providers respond with quotes. Hasi Direct gives companies an organized structure to create and track assignments, manage providers, and handle invoices across a portfolio of properties.',
  },
  {
    q: 'How do I get started with Hasi Direct?',
    a: 'Contact Hasi Aruba via the contact page or WhatsApp to discuss your needs and set up a company account. There is no self-serve sign-up for Hasi Direct at this time.',
  },
  {
    q: 'What types of maintenance does Hasi Direct cover?',
    a: 'Hasi Direct works with the full range of services available on Hasi Aruba — handyman, AC, plumbing, electrical, cleaning, pool maintenance, and more.',
  },
];

export default function HasiDirectPublicPage() {
  return (
    <div className="min-h-screen flex flex-col" style={{ background: '#FCFBF8' }}>
      <PageHead
        title="Hasi Direct | Organized Property Maintenance in Aruba"
        description="Hasi Direct is an organized maintenance solution for property management companies in Aruba. Track assignments, manage invoices, and coordinate providers."
        canonical="https://hasiaruba.com/hasi-direct"
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(SCHEMA) }}
      />
      <Header />
      <main className="flex-1">

        {/* Hero */}
        <section style={{ background: 'linear-gradient(135deg, #062B4F 0%, #084C74 100%)' }} className="py-16 sm:py-24">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-4xl">
            <div
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-semibold mb-5"
              style={{ background: 'rgba(16,166,166,0.2)', color: '#5DD8D8' }}
            >
              <Building2 className="h-3.5 w-3.5" />
              For property companies
            </div>
            <h1 className="font-display text-4xl sm:text-5xl font-bold mb-5 text-white">
              Hasi Direct — Organized Maintenance for Property Companies
            </h1>
            <p className="text-lg max-w-2xl leading-relaxed mb-8" style={{ color: '#A8C4D4' }}>
              Hasi Direct is a platform within Hasi Aruba built for property management companies and rental operators
              who need an organized way to handle maintenance across multiple properties.
            </p>
            <Link href="/contact">
              <Button size="lg" className="gap-2 h-12 px-8 font-semibold shadow-md" style={{ background: '#10A6A6' }}>
                Get in touch
                <ArrowRight className="h-5 w-5" />
              </Button>
            </Link>
          </div>
        </section>

        {/* What is Hasi Direct */}
        <section className="py-14 sm:py-20">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-4xl">
            <h2 className="font-display text-2xl sm:text-3xl font-bold mb-4" style={{ color: '#062B4F' }}>
              What is Hasi Direct?
            </h2>
            <p className="text-base leading-relaxed max-w-2xl" style={{ color: '#60758A' }}>
              Standard maintenance requests on Hasi Aruba work well for individual jobs. Hasi Direct extends this
              with an organized structure for companies that manage maintenance regularly: create assignments per
              property, assign and track providers, log invoices, and keep a complete history of work carried out
              across your portfolio.
            </p>
          </div>
        </section>

        {/* Benefits */}
        <section style={{ background: '#F6F1E8' }} className="py-14 sm:py-20">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-4xl">
            <h2 className="font-display text-2xl sm:text-3xl font-bold mb-8 text-center" style={{ color: '#062B4F' }}>
              What Hasi Direct provides
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
              {BENEFITS.map((b) => {
                const Icon = b.icon;
                return (
                  <div key={b.title} className="rounded-2xl p-6" style={{ background: 'white', border: '1.5px solid rgba(6,43,79,0.07)' }}>
                    <div className="w-11 h-11 rounded-xl flex items-center justify-center mb-4" style={{ background: b.bg }}>
                      <Icon className="h-6 w-6" style={{ color: b.color }} />
                    </div>
                    <h3 className="font-semibold mb-2" style={{ color: '#062B4F' }}>{b.title}</h3>
                    <p className="text-sm leading-relaxed" style={{ color: '#60758A' }}>{b.desc}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* How to get started */}
        <section className="py-14 sm:py-20">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-4xl">
            <h2 className="font-display text-2xl sm:text-3xl font-bold mb-8" style={{ color: '#062B4F' }}>
              How to get started
            </h2>
            <div className="space-y-4">
              {[
                { n: 1, icon: MessageSquare, text: 'Contact Hasi Aruba via WhatsApp or the contact page to discuss your property management needs.' },
                { n: 2, icon: Building2, text: 'We set up your company account in Hasi Direct, configured for your properties and team.' },
                { n: 3, icon: ClipboardList, text: 'Create assignments, coordinate providers, and track work across your portfolio.' },
                { n: 4, icon: CheckCircle2, text: 'Review invoices and mark payments as work is completed.' },
              ].map((step, idx, arr) => {
                const Icon = step.icon;
                return (
                  <div key={step.n}>
                    <div className="flex gap-5 items-start rounded-2xl p-6" style={{ background: 'white', border: '1.5px solid rgba(6,43,79,0.07)' }}>
                      <div className="w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0 text-sm font-bold text-white" style={{ background: '#062B4F' }}>
                        {step.n}
                      </div>
                      <div className="flex items-start gap-3 flex-1 pt-1">
                        <Icon className="h-5 w-5 flex-shrink-0 mt-0.5" style={{ color: '#10A6A6' }} />
                        <p className="text-sm leading-relaxed" style={{ color: '#384B5F' }}>{step.text}</p>
                      </div>
                    </div>
                    {idx < arr.length - 1 && (
                      <div className="flex justify-start ml-[30px] my-1">
                        <div className="w-px h-4" style={{ background: 'rgba(16,166,166,0.3)' }} />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* FAQ */}
        <section style={{ background: '#F6F1E8' }} className="py-14 sm:py-20">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-3xl">
            <div className="flex items-center gap-3 mb-8">
              <HelpCircle className="h-6 w-6" style={{ color: '#10A6A6' }} />
              <h2 className="font-display text-2xl sm:text-3xl font-bold" style={{ color: '#062B4F' }}>
                Frequently asked questions
              </h2>
            </div>
            <div className="space-y-4">
              {FAQS.map((faq, i) => (
                <div key={i} className="rounded-2xl p-6" style={{ background: 'white', border: '1.5px solid rgba(6,43,79,0.08)' }}>
                  <h3 className="font-semibold mb-2" style={{ color: '#062B4F' }}>{faq.q}</h3>
                  <p className="text-sm leading-relaxed" style={{ color: '#60758A' }}>{faq.a}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* CTA */}
        <section style={{ background: '#062B4F' }} className="py-14 sm:py-20">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-3xl text-center">
            <h2 className="font-display text-3xl sm:text-4xl font-bold mb-4 text-white">
              Interested in Hasi Direct?
            </h2>
            <p className="mb-8 text-base" style={{ color: '#A8C4D4' }}>
              Contact us to discuss your company's maintenance needs and how Hasi Direct can help.
            </p>
            <div className="flex flex-col sm:flex-row gap-4 justify-center">
              <Link href="/contact">
                <Button size="lg" className="gap-2 h-12 px-10 font-semibold text-base" style={{ background: '#10A6A6' }}>
                  Contact Hasi Aruba
                  <ArrowRight className="h-5 w-5" />
                </Button>
              </Link>
              <Link href="/property-maintenance-aruba">
                <Button size="lg" variant="outline" className="gap-2 h-12 px-10 font-semibold text-base border-white/30 text-white hover:bg-white/10 bg-transparent">
                  Property maintenance overview
                </Button>
              </Link>
            </div>
          </div>
        </section>

        {/* Related */}
        <section className="py-10 sm:py-14">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-4xl">
            <h2 className="font-semibold mb-4 text-sm uppercase tracking-wide" style={{ color: '#60758A' }}>
              Related pages
            </h2>
            <div className="flex flex-wrap gap-3">
              {[
                { href: '/property-maintenance-aruba', label: 'Property Maintenance' },
                { href: '/vacation-rental-maintenance-aruba', label: 'Vacation Rental Maintenance' },
                { href: '/maintenance-aruba', label: 'All Maintenance Services' },
              ].map((link) => (
                <Link key={link.href} href={link.href}>
                  <span
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-sm font-medium border"
                    style={{ borderColor: 'rgba(6,43,79,0.15)', color: '#062B4F', background: 'white' }}
                  >
                    {link.label}
                  </span>
                </Link>
              ))}
            </div>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}

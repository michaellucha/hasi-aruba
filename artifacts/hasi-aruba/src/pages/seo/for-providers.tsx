import { Link } from 'wouter';
import { PageHead } from '@/components/PageHead';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { Button } from '@/components/ui/button';
import {
  ArrowRight, Wrench, ClipboardList, FileText,
  Star, Users, HelpCircle, CheckCircle2, DollarSign,
} from 'lucide-react';

const SCHEMA = {
  '@context': 'https://schema.org',
  '@type': 'Organization',
  name: 'Hasi Aruba',
  url: 'https://hasiaruba.com',
  description: 'Hasi Aruba connects maintenance professionals with customers and property companies in Aruba.',
  areaServed: { '@type': 'Place', name: 'Aruba' },
};

const HOW_IT_WORKS = [
  {
    icon: ClipboardList,
    title: 'Receive relevant requests',
    desc: 'Customers and property companies submit maintenance requests. You review open requests in your service area and categories, and decide which ones to respond to.',
    color: '#10A6A6', bg: '#EAF9F7',
  },
  {
    icon: FileText,
    title: 'Send a quote or inspection offer',
    desc: 'Respond with a price quote based on the description, or propose an on-site inspection if the job needs it. The customer sees your response alongside others.',
    color: '#084C74', bg: '#EAF9F7',
  },
  {
    icon: CheckCircle2,
    title: 'Get selected and start the job',
    desc: 'If the customer selects you, you\'re connected and can confirm the details directly. Hasi Aruba tracks the job through completion.',
    color: '#FFB51B', bg: '#FFF8E7',
  },
  {
    icon: DollarSign,
    title: 'Invoice and payment tracking',
    desc: 'Submit your invoice through the platform. The customer reviews and the payment is tracked. Hasi Aruba maintains a clear record for both parties.',
    color: '#10A6A6', bg: '#EAF9F7',
  },
];

const CATEGORIES = [
  'Handyman and general repairs', 'Air conditioning service and repair', 'Plumbing',
  'Electrical work', 'Carpentry and woodwork', 'Painting', 'Tiling and flooring',
  'Roofing and waterproofing', 'Masonry and construction', 'Garden and landscaping',
  'Pool maintenance', 'Cleaning services', 'Pest control', 'Appliance repair',
  'Moving and hauling', 'Security systems',
];

const FAQS = [
  {
    q: 'How do I join Hasi Aruba as a provider?',
    a: 'Start by completing the application on the Apply page. We\'ll review your information and contact you about the next steps, including the verification process.',
  },
  {
    q: 'Is there a fee to join?',
    a: 'Hasi Aruba charges a service fee on jobs completed through the platform. There is no upfront joining fee. The fee structure is explained during the onboarding process.',
  },
  {
    q: 'How do I receive requests?',
    a: 'Once you\'re active on the platform, you\'ll receive notifications for new requests in your service area and categories. You can review each request and decide whether to respond.',
  },
  {
    q: 'Can I choose which jobs to respond to?',
    a: 'Yes. You decide which requests to respond to based on the job description, location, budget, and your current availability. There is no obligation to respond to every request.',
  },
  {
    q: 'What areas of Aruba can I serve?',
    a: 'You choose your service area during setup. Providers can cover one or more areas across the island.',
  },
  {
    q: 'How does invoicing work?',
    a: 'After a job is completed, you submit your invoice through the Hasi Aruba platform. The customer is notified and the payment status is tracked. This keeps a clear record for both parties.',
  },
];

export default function ForProvidersPage() {
  return (
    <div className="min-h-screen flex flex-col" style={{ background: '#FCFBF8' }}>
      <PageHead
        title="Join Hasi Aruba as a Provider | Maintenance Professionals in Aruba"
        description="Work with Hasi Aruba as a maintenance professional in Aruba. Receive relevant job requests, submit quotes, and build your client base."
        canonical="https://hasiaruba.com/for-providers"
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(SCHEMA) }}
      />
      <Header />
      <main className="flex-1">

        {/* Hero */}
        <section style={{ background: 'linear-gradient(135deg, #F6F1E8 0%, #EAF9F7 100%)' }} className="py-16 sm:py-24">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-4xl">
            <div
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-semibold mb-5"
              style={{ background: '#EAF9F7', color: '#10A6A6', border: '1px solid rgba(16,166,166,0.3)' }}
            >
              <Wrench className="h-3.5 w-3.5" />
              For maintenance professionals
            </div>
            <h1 className="font-display text-4xl sm:text-5xl font-bold mb-5" style={{ color: '#062B4F' }}>
              Work with Hasi Aruba as a Maintenance Professional
            </h1>
            <p className="text-lg max-w-2xl leading-relaxed mb-8" style={{ color: '#60758A' }}>
              Hasi Aruba connects maintenance professionals with customers and property companies across Aruba.
              Receive job requests in your service area, respond with quotes, and build a steady client base
              through the platform.
            </p>
            <Link href="/apply">
              <Button size="lg" className="gap-2 h-12 px-8 font-semibold shadow-md" style={{ background: '#10A6A6' }}>
                Apply to join
                <ArrowRight className="h-5 w-5" />
              </Button>
            </Link>
          </div>
        </section>

        {/* Why join */}
        <section className="py-14 sm:py-20">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-4xl">
            <h2 className="font-display text-2xl sm:text-3xl font-bold mb-6" style={{ color: '#062B4F' }}>
              Why join Hasi Aruba?
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {[
                { icon: Users, title: 'Access to customers and property companies', desc: 'Receive requests from homeowners, renters, and property management companies looking for professionals in your trade.' },
                { icon: ClipboardList, title: 'You choose which jobs to take', desc: 'Review open requests and respond only to the ones that match your skills, location, and availability.' },
                { icon: FileText, title: 'Organized job and invoice tracking', desc: 'Track active jobs and submitted invoices through the platform. Keep a clear record without manual follow-up.' },
                { icon: Star, title: 'Build your reputation', desc: 'Customers can leave reviews after a job. A strong rating helps you stand out when new requests come in.' },
              ].map((item) => {
                const Icon = item.icon;
                return (
                  <div key={item.title} className="rounded-2xl p-6 flex gap-4" style={{ background: 'white', border: '1.5px solid rgba(6,43,79,0.07)' }}>
                    <div className="w-11 h-11 rounded-xl flex items-center justify-center flex-shrink-0" style={{ background: '#EAF9F7' }}>
                      <Icon className="h-5 w-5" style={{ color: '#10A6A6' }} />
                    </div>
                    <div>
                      <h3 className="font-semibold mb-1" style={{ color: '#062B4F' }}>{item.title}</h3>
                      <p className="text-sm leading-relaxed" style={{ color: '#60758A' }}>{item.desc}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* How it works for providers */}
        <section style={{ background: '#F6F1E8' }} className="py-14 sm:py-20">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-4xl">
            <h2 className="font-display text-2xl sm:text-3xl font-bold mb-8 text-center" style={{ color: '#062B4F' }}>
              How it works for providers
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
              {HOW_IT_WORKS.map((step) => {
                const Icon = step.icon;
                return (
                  <div key={step.title} className="rounded-2xl p-6" style={{ background: 'white', border: '1.5px solid rgba(6,43,79,0.07)' }}>
                    <div className="w-11 h-11 rounded-xl flex items-center justify-center mb-4" style={{ background: step.bg }}>
                      <Icon className="h-5 w-5" style={{ color: step.color }} />
                    </div>
                    <h3 className="font-semibold mb-2" style={{ color: '#062B4F' }}>{step.title}</h3>
                    <p className="text-sm leading-relaxed" style={{ color: '#60758A' }}>{step.desc}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Categories */}
        <section className="py-14 sm:py-20">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-4xl">
            <h2 className="font-display text-2xl sm:text-3xl font-bold mb-4" style={{ color: '#062B4F' }}>
              Service categories
            </h2>
            <p className="text-sm mb-6" style={{ color: '#60758A' }}>
              Providers on Hasi Aruba work across a wide range of trades and services, including:
            </p>
            <div className="flex flex-wrap gap-2">
              {CATEGORIES.map((cat) => (
                <span
                  key={cat}
                  className="px-3 py-1.5 rounded-full text-sm font-medium"
                  style={{ background: '#EAF9F7', color: '#084C74' }}
                >
                  {cat}
                </span>
              ))}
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
              Ready to join the platform?
            </h2>
            <p className="mb-8 text-base" style={{ color: '#A8C4D4' }}>
              Complete the application and our team will review your details and be in touch.
            </p>
            <Link href="/apply">
              <Button size="lg" className="gap-2 h-12 px-10 font-semibold text-base" style={{ background: '#10A6A6' }}>
                Apply to join Hasi Aruba
                <ArrowRight className="h-5 w-5" />
              </Button>
            </Link>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  );
}

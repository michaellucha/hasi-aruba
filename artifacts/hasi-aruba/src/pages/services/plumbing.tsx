import { useState } from 'react';
import { Link, useLocation } from 'wouter';
import { PageHead } from '@/components/PageHead';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { Button } from '@/components/ui/button';
import {
  ArrowRight, CheckCircle2, MapPin, Droplets, Users, BadgeDollarSign,
  KeyRound, Wrench, AlertTriangle, Clock, HelpCircle, FileText, MessageSquare,
  Plus, Minus, Bath, CircleGauge, Flame, Pipette, Building2, House, Waves
} from 'lucide-react';

import heroImage from '@assets/hasi-plumbing-aruba-drain-cleaning-hero_1787575251198.jpg';
import rootImage from '@assets/hasi-plumbing-aruba-tree-root-blockage-1_1787575251203.webp';

const FAQS = [
  {
    q: 'How do I find a plumber in Aruba?',
    a: 'Submit a plumbing request through Hasi with the issue, area, and any helpful photos or videos. Available local professionals can respond, and you decide who to work with.',
  },
  {
    q: 'Can I request drain cleaning through Hasi?',
    a: 'Yes. You can request help for slow, clogged, or recurring drain problems and share details that help a professional understand the job.',
  },
  {
    q: 'Can I upload pictures or videos?',
    a: 'Yes. The request flow lets you add photos or videos so available professionals can see the problem before responding.',
  },
  {
    q: 'Do I need a Hasi account?',
    a: 'No. You can submit a request without creating an account and keep the tracking link that Hasi provides after submission.',
  },
  {
    q: 'Is submitting a plumbing request free?',
    a: 'Yes. Submitting a request through Hasi is free. You can review available responses before choosing a professional.',
  },
  {
    q: 'Can I request urgent plumbing help?',
    a: 'Yes. Mark the request as urgent so available professionals can identify it as a priority request. Availability and response times are not guaranteed.',
  },
  {
    q: 'Can I request service for a vacation rental?',
    a: 'Yes. Hasi requests can describe work at residential homes, vacation rentals, apartments, and commercial properties.',
  },
];

const SCHEMA = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Service',
      name: 'Plumbing Services in Aruba',
      description: 'Hasi Aruba helps customers request plumbing service and connect with available local professionals for drains, leaks, toilets, fixtures, and water heaters.',
      provider: { '@type': 'Organization', name: 'Hasi Aruba', url: 'https://hasiaruba.com' },
      areaServed: { '@type': 'Place', name: 'Aruba' },
      serviceType: 'Plumbing services marketplace',
      url: 'https://hasiaruba.com/services/plumbing',
    },
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://hasiaruba.com/' },
        { '@type': 'ListItem', position: 2, name: 'Services', item: 'https://hasiaruba.com/services' },
        { '@type': 'ListItem', position: 3, name: 'Plumbing', item: 'https://hasiaruba.com/services/plumbing' },
      ],
    },
    {
      '@type': 'FAQPage',
      mainEntity: FAQS.map((faq) => ({
        '@type': 'Question',
        name: faq.q,
        acceptedAnswer: { '@type': 'Answer', text: faq.a },
      })),
    },
  ],
};

const COMMON_REQUESTS = [
  { text: 'Clogged Drains', issue: 'Clogged Drain', icon: Wrench },
  { text: 'Drain Cleaning', issue: 'Drain Cleaning', icon: Pipette },
  { text: 'Toilet Repair', issue: 'Toilet Problem', icon: Bath },
  { text: 'Faucet Repair', issue: 'Faucet / Sink', icon: Droplets },
  { text: 'Water Leaks', issue: 'Water Leak', icon: AlertTriangle },
  { text: 'Shower Repair', issue: 'Shower', icon: Bath },
  { text: 'Sink Repair', issue: 'Faucet / Sink', icon: Wrench },
  { text: 'Pipe Repair', issue: 'Pipe Problem', icon: Pipette },
  { text: 'Water Heater', issue: 'Water Heater', icon: Flame },
  { text: 'Water Pressure', issue: 'Water Pressure', icon: CircleGauge },
  { text: 'Other Plumbing Issue', issue: 'Other', icon: HelpCircle },
];

const AREAS = [
  'Noord', 'Palm Beach', 'Oranjestad', 'Santa Cruz', 'Savaneta',
  'Paradera', 'Pos Chiquito', 'San Nicolas', 'Piedra Plat', 'Bubali',
  'Tanki Leendert', 'Dakota', 'Eagle Beach', 'Malmok',
];

function requestHref(issue?: string, urgent = false) {
  const params = new URLSearchParams({ category: 'plumbing' });
  if (issue) params.set('issue', issue);
  if (urgent) params.set('priority', 'urgent');
  return `/request?${params.toString()}`;
}

function FaqItem({ q, a }: { q: string; a: string }) {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <div 
      className="border-b border-gray-200 last:border-0"
      data-testid={`faq-item-${q.replace(/\s+/g, '-').toLowerCase().slice(0, 20)}`}
    >
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className="w-full py-6 flex items-center justify-between text-left focus:outline-none group"
        aria-expanded={isOpen}
        data-testid={`button-faq-${q.replace(/\s+/g, '-').toLowerCase().slice(0, 20)}`}
      >
        <h3 className="font-semibold text-lg text-[#062B4F] group-hover:text-[#10A6A6] transition-colors pr-4">
          {q}
        </h3>
        <div className="flex-shrink-0 w-8 h-8 rounded-full bg-[#EAF9F7] flex items-center justify-center text-[#10A6A6]">
          {isOpen ? <Minus className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
        </div>
      </button>
      <div 
        className={`overflow-hidden transition-all duration-300 ease-in-out ${
          isOpen ? 'max-h-96 opacity-100 mb-6' : 'max-h-0 opacity-0 mb-0'
        }`}
      >
        <p className="text-[#60758A] leading-relaxed pr-8">
          {a}
        </p>
      </div>
    </div>
  );
}

export default function PlumbingArubaPage() {
  const [location] = useLocation();
  const isLegacyPath = location === '/plumbing-aruba';

  return (
    <div className="min-h-screen flex flex-col bg-[#FCFBF8]">
      <PageHead
        title="Plumbing Services in Aruba | Hasi Aruba"
        description="Request plumbing help in Aruba for drains, leaks, toilets, fixtures, water heaters, and more. Hasi connects you with available local professionals."
        canonical="https://hasiaruba.com/services/plumbing"
        noIndex={isLegacyPath}
        ogImage={`https://hasiaruba.com${heroImage}`}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(SCHEMA) }}
      />
      <Header />

      <main className="flex-1">
        {/* ── HERO ── */}
        <section className="relative overflow-hidden pt-12 pb-20 sm:pt-20 sm:pb-32 bg-gradient-to-br from-[#F6F1E8] to-[#EAF9F7]">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8">
            <div className="grid lg:grid-cols-2 gap-12 lg:gap-16 items-center">
              <div className="max-w-2xl">
                <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/60 border border-[#10A6A6]/20 mb-6" data-testid="text-plumbing-local-pros">
                  <span className="w-2 h-2 rounded-full bg-[#10A6A6] motion-safe:animate-pulse" />
                  <span className="text-xs font-semibold tracking-wide uppercase text-[#084C74]">
                    Local plumbing professionals in Aruba
                  </span>
                </div>
                
                <h1 className="font-display text-4xl sm:text-5xl lg:text-6xl font-bold leading-tight mb-6 text-[#062B4F]">
                  Plumbing Services in Aruba
                </h1>
                
                <p className="text-lg sm:text-xl text-[#60758A] leading-relaxed mb-8">
                  Whether it’s a clogged drain, a leaking pipe, a broken toilet, a water heater issue, or a plumbing installation, Hasi Aruba helps you connect with available local professionals.
                </p>
                
                <div className="flex flex-col sm:flex-row gap-4">
                  <Link href={requestHref()}>
                    <Button 
                      size="lg" 
                      className="h-14 px-8 text-base font-semibold shadow-lg hover:shadow-xl transition-all hover:-translate-y-0.5 bg-[#10A6A6] hover:bg-[#0d8c8c] text-white w-full sm:w-auto gap-2"
                      data-testid="link-request-plumbing-hero"
                    >
                      Request plumbing service
                      <ArrowRight className="h-5 w-5" />
                    </Button>
                  </Link>
                </div>
                <ul className="mt-6 grid gap-3 sm:grid-cols-3 text-sm font-medium text-[#60758A]" data-testid="list-plumbing-trust-points">
                  <li className="flex items-center gap-2"><Users className="h-4 w-4 text-[#10A6A6]" /> Local professionals</li>
                  <li className="flex items-center gap-2"><BadgeDollarSign className="h-4 w-4 text-[#10A6A6]" /> Free to request</li>
                  <li className="flex items-center gap-2"><KeyRound className="h-4 w-4 text-[#10A6A6]" /> No account required</li>
                </ul>
              </div>
              
              <div className="relative group">
                <div className="absolute inset-0 bg-[#10A6A6] rounded-3xl translate-x-3 translate-y-3 sm:translate-x-6 sm:translate-y-6 opacity-20 transition-transform duration-500 group-hover:translate-x-4 group-hover:translate-y-4" />
                <div className="relative aspect-[4/3] rounded-3xl overflow-hidden shadow-2xl bg-white border-8 border-white">
                  <img 
                    src={heroImage} 
                    alt="Plumbing professional cleaning a drain in a shower in Aruba" 
                     width={1024}
                     height={576}
                     className="w-full h-full object-cover transition-transform duration-700 motion-reduce:transition-none group-hover:scale-105 motion-reduce:group-hover:scale-100"
                    data-testid="img-plumbing-hero"
                  />
                </div>
                <div className="absolute -bottom-6 -left-6 sm:bottom-10 sm:-left-10 bg-white p-4 rounded-2xl shadow-xl flex items-center gap-4 border border-gray-100" data-testid="text-plumbing-marketplace-badge">
                  <div className="w-12 h-12 rounded-full bg-[#EAF9F7] flex items-center justify-center">
                    <Building2 className="h-6 w-6 text-[#10A6A6]" />
                  </div>
                  <div>
                    <p className="text-sm font-bold text-[#062B4F]">One local request</p>
                    <p className="text-xs text-[#60758A]">Available professionals can respond</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ── COMMON REQUESTS ── */}
        <section className="py-20 sm:py-32 bg-white">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8">
            <div className="text-center max-w-3xl mx-auto mb-16">
              <h2 className="font-display text-3xl sm:text-4xl font-bold text-[#062B4F] mb-4">
                Common Plumbing Problems We Help With
              </h2>
              <p className="text-lg text-[#60758A]">
                Choose the closest match to start a request with the plumbing issue already noted.
              </p>
            </div>
            
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6">
              {COMMON_REQUESTS.map((request, i) => {
                const Icon = request.icon;
                return (
                  <Link
                    key={request.text}
                    href={requestHref(request.issue)}
                    className="group flex items-start gap-4 p-6 rounded-2xl bg-[#FCFBF8] border border-gray-100 hover:border-[#10A6A6]/30 hover:shadow-md transition-all duration-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#10A6A6]"
                    data-testid={`link-plumbing-request-${i}`}
                  >
                    <div className="w-10 h-10 rounded-xl bg-white shadow-sm flex items-center justify-center flex-shrink-0 group-hover:bg-[#10A6A6] transition-colors duration-300">
                      <Icon className="h-5 w-5 text-[#10A6A6] group-hover:text-white transition-colors duration-300" />
                    </div>
                    <div className="flex-1">
                      <p className="text-[#062B4F] font-medium leading-snug">{request.text}</p>
                      <span className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-[#10A6A6]">
                        Start a request <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-1" />
                      </span>
                    </div>
                  </Link>
                );
              })}
            </div>
          </div>
        </section>

        {/* ── ROOT-BLOCKAGE FEATURE + HOW IT WORKS ── */}
        <section className="py-20 sm:py-32 bg-[#F6F1E8]">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8">
            <div className="grid lg:grid-cols-2 gap-16 items-center">
              
              <div className="order-2 lg:order-1 relative group">
                <div className="absolute inset-0 bg-[#062B4F] rounded-3xl -translate-x-3 -translate-y-3 sm:-translate-x-5 sm:-translate-y-5 opacity-10 transition-transform duration-500 group-hover:-translate-x-4 group-hover:-translate-y-4" />
                <div className="relative aspect-square sm:aspect-[4/3] rounded-3xl overflow-hidden shadow-xl border-4 border-white bg-white">
                  <img 
                    src={rootImage} 
                    alt="Tree root blockage pulled from an Aruba plumbing drain" 
                     width={1024}
                     height={576}
                     loading="lazy"
                     className="w-full h-full object-cover transition-transform duration-700 motion-reduce:transition-none group-hover:scale-105 motion-reduce:group-hover:scale-100"
                    data-testid="img-root-blockage"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/60 to-transparent opacity-80" />
                  <div className="absolute bottom-0 left-0 right-0 p-6 sm:p-8">
                    <p className="text-white font-medium text-lg leading-snug">
                       "Photos can help local professionals understand whether a drain problem may need an inspection before they quote."
                    </p>
                  </div>
                </div>
              </div>

              <div className="order-1 lg:order-2">
                <h2 className="font-display text-3xl sm:text-4xl font-bold text-[#062B4F] mb-6">
                  From Simple Clogs to Complex Blockages
                </h2>
                <p className="text-lg text-[#60758A] mb-10 leading-relaxed">
                  A slow sink can be a simple clean-out; repeated blockages or drainage outside the home can need a closer look. Share what you’re seeing and attach a photo or video when it helps.
                </p>
                <div className="mb-10 rounded-2xl border border-[#10A6A6]/20 bg-white/70 p-5" data-testid="text-plumbing-property-types">
                  <p className="font-semibold text-[#062B4F]">For homes, vacation rentals, apartments, and commercial properties.</p>
                  <p className="mt-1 text-sm leading-relaxed text-[#60758A]">Requests are reviewed by independent local professionals; Hasi does not perform the plumbing work.</p>
                </div>
                <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#062B4F] mb-6">
                  How Hasi Helps You Find a Plumber
                </h2>
                <div className="space-y-8">
                  {[
                    {
                      icon: FileText,
                      title: '1. Describe the issue',
                      desc: 'Tell us what’s wrong, where it is, and add photos or video if they make the issue clearer.'
                    },
                    {
                      icon: MessageSquare,
                      title: '2. Providers respond',
                      desc: 'Available independent professionals can review your request and respond with next steps.'
                    },
                    {
                      icon: CheckCircle2,
                      title: '3. You choose',
                      desc: 'Review the responses and decide who you want to contact. You stay in control.'
                    }
                  ].map((step, i) => (
                    <div key={i} className="flex items-start gap-5">
                      <div className="w-12 h-12 rounded-xl bg-white border border-[#10A6A6]/20 flex items-center justify-center flex-shrink-0 shadow-sm">
                        <step.icon className="h-6 w-6 text-[#10A6A6]" />
                      </div>
                      <div>
                        <h3 className="text-xl font-bold text-[#062B4F] mb-1">{step.title}</h3>
                        <p className="text-[#60758A] leading-relaxed">{step.desc}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
              
            </div>
          </div>
        </section>

        {/* ── SERVICE-SPECIFIC SEO CONTENT ── */}
        <section className="py-20 sm:py-28 bg-white">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8">
            <div className="max-w-3xl mb-12">
              <p className="text-sm font-bold uppercase tracking-[0.18em] text-[#10A6A6]">Plumbing help, clearly explained</p>
              <h2 className="mt-3 font-display text-3xl sm:text-4xl font-bold text-[#062B4F]">Request the right kind of plumbing support</h2>
            </div>
            <div className="grid gap-6 md:grid-cols-2">
              {[
                {
                  title: 'Drain Cleaning and Blocked Drains',
                  body: 'Slow drains, standing water, recurring clogs, and blocked toilets can have different causes. Share where the blockage is and how often it happens so a professional can decide whether a clean-out or an inspection may be needed.',
                  issue: 'Drain Cleaning',
                  icon: Wrench,
                },
                {
                  title: 'Water Leak Repair',
                  body: 'A visible drip, a damp wall, water around a fitting, or an unexpected change in pressure can all be useful details. If water is actively causing damage, turn off the appropriate water supply when it is safe to do so.',
                  issue: 'Water Leak',
                  icon: Waves,
                },
                {
                  title: 'Toilet Repair and Replacement',
                  body: 'From a toilet that keeps running to a weak flush, leak, or replacement request, describe the symptoms and the property type. Photos can make it easier for a professional to understand the setup.',
                  issue: 'Toilet Problem',
                  icon: Bath,
                },
                {
                  title: 'Faucet, Sink, and Shower Repair',
                  body: 'Request help for leaking taps, loose fittings, blocked sinks, shower valves, or fixture upgrades. Tell us which room is affected and whether the issue is repair, replacement, or installation.',
                  issue: 'Faucet / Sink',
                  icon: Droplets,
                },
                {
                  title: 'Water Heater Services',
                  body: 'When a water heater is not heating, leaking, or needs installation, include the unit type, location, and what changed. Some jobs may need an on-site assessment before a quote is possible.',
                  issue: 'Water Heater',
                  icon: Flame,
                },
                {
                  title: 'Residential and Commercial Plumbing',
                  body: 'Hasi can help you describe plumbing work at homes, vacation rentals, apartments, shops, and commercial properties. Include access notes and the best on-site contact when they are relevant.',
                  issue: 'Other',
                  icon: House,
                },
              ].map((service) => {
                const Icon = service.icon;
                return (
                  <article key={service.title} className="rounded-3xl border border-gray-100 bg-[#FCFBF8] p-7 sm:p-8" data-testid={`card-plumbing-service-${service.issue.toLowerCase().replace(/\W+/g, '-')}`}>
                    <Icon className="h-6 w-6 text-[#10A6A6]" />
                    <h2 className="mt-5 font-display text-2xl font-bold text-[#062B4F]">{service.title}</h2>
                    <p className="mt-3 leading-relaxed text-[#60758A]">{service.body}</p>
                    <Link href={requestHref(service.issue)} className="mt-5 inline-flex items-center gap-2 text-sm font-bold text-[#10A6A6] hover:text-[#0d8c8c]" data-testid={`link-plumbing-service-${service.issue.toLowerCase().replace(/\W+/g, '-')}`}>
                      Request help for this issue <ArrowRight className="h-4 w-4" />
                    </Link>
                  </article>
                );
              })}
            </div>
          </div>
        </section>

        {/* ── URGENT CTA ── */}
        <section className="bg-[#EAF9F7] py-12 sm:py-16">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8">
            <div className="mx-auto flex max-w-5xl flex-col items-start justify-between gap-6 rounded-3xl border border-[#10A6A6]/20 bg-white p-7 shadow-sm sm:flex-row sm:items-center sm:p-10">
              <div className="flex gap-4">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#10A6A6]/10">
                  <AlertTriangle className="h-6 w-6 text-[#10A6A6]" />
                </div>
                <div>
                  <h2 className="font-display text-2xl font-bold text-[#062B4F]">Need Urgent Plumbing Help?</h2>
                  <p className="mt-2 max-w-2xl leading-relaxed text-[#60758A]">Mark your request as urgent so available professionals can identify it as a priority. Availability and response times are not guaranteed.</p>
                </div>
              </div>
              <Link href={requestHref(undefined, true)} className="w-full shrink-0 sm:w-auto">
                <Button className="h-12 w-full bg-[#062B4F] px-6 font-semibold text-white hover:bg-[#084C74]" data-testid="link-request-urgent-plumbing">
                  Request urgent help
                  <Clock className="ml-2 h-4 w-4" />
                </Button>
              </Link>
            </div>
          </div>
        </section>

        {/* ── AREAS SERVED ── */}
        <section className="py-16 bg-white border-y border-gray-100">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-4xl text-center">
            <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-[#EAF9F7] mb-4">
              <MapPin className="h-6 w-6 text-[#10A6A6]" />
            </div>
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#062B4F] mb-6">
              Areas served in Aruba
            </h2>
            <div className="flex flex-wrap justify-center gap-2 sm:gap-3">
              {AREAS.map((area) => (
                <span
                  key={area}
                  className="px-4 py-2 rounded-full text-sm font-medium bg-[#FCFBF8] text-[#084C74] border border-gray-200"
                >
                  {area}
                </span>
              ))}
              <span className="px-4 py-2 rounded-full text-sm font-medium bg-[#10A6A6]/10 text-[#10A6A6] border border-[#10A6A6]/20">
                And all across the island
              </span>
            </div>
          </div>
        </section>

        {/* ── FAQS ── */}
        <section className="py-20 sm:py-32 bg-[#FCFBF8]">
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-3xl">
            <div className="text-center mb-12">
              <HelpCircle className="h-10 w-10 text-[#10A6A6] mx-auto mb-4" />
              <h2 className="font-display text-3xl sm:text-4xl font-bold text-[#062B4F]">
                Frequently asked questions
              </h2>
            </div>
            
            <div className="bg-white rounded-3xl shadow-sm border border-gray-100 p-6 sm:p-10">
              {FAQS.map((faq, i) => (
                <FaqItem key={i} q={faq.q} a={faq.a} />
              ))}
            </div>
          </div>
        </section>

        {/* ── CTA ── */}
        <section className="py-20 sm:py-32 bg-[#062B4F] relative overflow-hidden">
          {/* Subtle background circles */}
          <div className="absolute top-0 left-0 w-96 h-96 bg-white opacity-5 rounded-full blur-3xl -translate-x-1/2 -translate-y-1/2 pointer-events-none" />
          <div className="absolute bottom-0 right-0 w-96 h-96 bg-[#10A6A6] opacity-20 rounded-full blur-3xl translate-x-1/3 translate-y-1/3 pointer-events-none" />
          
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-3xl text-center relative z-10">
            <h2 className="font-display text-3xl sm:text-5xl font-bold text-white mb-6">
              Ready to get your plumbing fixed?
            </h2>
            <p className="text-lg sm:text-xl text-[#A8C4D4] mb-10 max-w-2xl mx-auto">
              Don't let a small leak turn into a big problem. Submit your request today and connect with local professionals in Aruba.
            </p>
            <Link href={requestHref()}>
              <Button 
                size="lg" 
                className="h-16 px-10 text-lg font-bold shadow-xl hover:shadow-2xl transition-all hover:-translate-y-1 bg-[#10A6A6] hover:bg-[#0d8c8c] text-white w-full sm:w-auto"
                data-testid="link-request-plumbing-cta"
              >
                Request plumbing service
              </Button>
            </Link>
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
}
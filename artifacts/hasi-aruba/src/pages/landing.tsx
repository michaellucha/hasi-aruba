import { Link } from 'wouter';
import { useI18n } from '@/contexts/i18n-context';
import { useListCategories, useGetRecentReviews } from '@workspace/api-client-react';
import { PageHead } from '@/components/PageHead';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Header } from '@/components/header';
import { Footer } from '@/components/footer';
import { AppInstallBar } from '@/components/app-install-bar';
import {
  ArrowRight,
  CheckCircle2,
  Users,
  FileText,
  Star,
  MessageSquare,
  Shield,
  Lock,
  Mail,
  Eye,
  ClipboardList,
  Wrench,
  ExternalLink,
} from 'lucide-react';
import { categoryDescription } from '@/lib/service-categories';

const ORG_SCHEMA = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Organization',
      '@id': 'https://hasiaruba.com/#organization',
      name: 'Hasi Aruba',
      url: 'https://hasiaruba.com/',
      description: 'Hasi Aruba helps customers and property companies connect with local maintenance professionals in Aruba.',
      areaServed: { '@type': 'Place', name: 'Aruba' },
      contactPoint: {
        '@type': 'ContactPoint',
        contactType: 'customer support',
        url: 'https://hasiaruba.com/contact',
      },
    },
    {
      '@type': 'WebSite',
      '@id': 'https://hasiaruba.com/#website',
      name: 'Hasi Aruba',
      url: 'https://hasiaruba.com/',
      inLanguage: ['en-AW', 'es-AW'],
      publisher: { '@id': 'https://hasiaruba.com/#organization' },
    },
  ],
};

const SEO_SERVICE_LINKS = [
  { href: '/maintenance-aruba', label: 'Maintenance Services', icon: '🛠️' },
  { href: '/handyman-aruba', label: 'Handyman', icon: '🔨' },
  { href: '/ac-repair-aruba', label: 'AC Repair', icon: '❄️' },
  { href: '/services/plumbing', label: 'Plumbing', icon: '🔧' },
  { href: '/electrical-services-aruba', label: 'Electrical', icon: '⚡' },
  { href: '/property-maintenance-aruba', label: 'Property Maintenance', icon: '🏠' },
  { href: '/vacation-rental-maintenance-aruba', label: 'Vacation Rental Maintenance', icon: '🏖️' },
  { href: '/hasi-direct', label: 'Hasi Direct', icon: '🏢' },
];

// Category icon map (keyword-matched against the localised category name)
function categoryIcon(name: string) {
  const n = name.toLowerCase();
  if (n.includes('handyman')) return '🔨';
  if (n.includes('plumb')) return '🔧';
  // "electrical" but NOT "electronics" (electronics matched further down)
  if (n.includes('electr') && !n.includes('electronics')) return '⚡';
  if (n.includes('condition') || n.includes('refriger')) return '❄️';
  if (n.includes('appliance')) return '⚙️';
  if (n.includes('paint')) return '🎨';
  if (n.includes('tile') || n.includes('tiling') || n.includes('floor')) return '🪟';
  if (n.includes('carpent') || n.includes('woodwork')) return '🪚';
  if (n.includes('mason') || n.includes('construc')) return '🧱';
  if (n.includes('roof') || n.includes('waterproof')) return '🏗️';
  if (n.includes('garden') || n.includes('landscap')) return '🌿';
  if (n.includes('pool')) return '🏊';
  if (n.includes('clean')) return '🧹';
  if (n.includes('pest')) return '🐛';
  if (n.includes('security')) return '🔒';
  if (n.includes('moving') || n.includes('haul')) return '📦';
  if (n.includes('electronics') || n.includes('home electron')) return '📺';
  if (n.includes('vehicle') || n.includes('auto')) return '🚗';
  return '🛠️';
}

// Illustrated mockup of the Hasi flow
function HeroMockup({ t }: { t: (key: string) => string }) {
  return (
    <div className="relative w-full max-w-lg mx-auto overflow-hidden">
      {/* Example request label */}
      <p className="text-xs text-center mb-2 font-medium" style={{ color: '#60758A', opacity: 0.6 }}>Example request</p>

      {/* Faint Aruba island outline — behind the cards */}
      <div
        aria-hidden
        className="absolute inset-0 pointer-events-none flex items-center justify-center"
        style={{ zIndex: 0 }}
      >
        <svg
          viewBox="0 0 420 300"
          className="w-[115%] h-[115%]"
          xmlns="http://www.w3.org/2000/svg"
          style={{ opacity: 0.08 }}
          preserveAspectRatio="xMidYMid meet"
        >
          {/*
            Simplified Aruba silhouette — the island is roughly 3:1 elongated,
            oriented NW-SE. Northern coast is irregular; southern coast smoother.
            No tourist imagery — pure geographic outline only.
          */}
          <path
            d="M 42,148
               C 52,118 72,94 100,76
               C 126,60 158,50 190,46
               C 224,42 258,48 286,64
               C 314,80 334,104 348,126
               C 360,146 364,164 358,174
               C 350,186 330,190 304,188
               C 270,186 230,172 192,158
               C 152,144 110,132 78,132
               C 56,132 36,164 42,148 Z"
            fill="none"
            stroke="#10A6A6"
            strokeWidth="2"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </svg>
      </div>

      {/* Card stack visual */}
      <div className="relative space-y-4" style={{ zIndex: 1 }}>
        {/* Step 1 — request card */}
        <div
          className="rounded-2xl p-4 shadow-md border hasi-step hasi-step-1"
          style={{ background: 'white', borderColor: '#e2e8f0' }}
        >
          {/* Row 1: step number + title/subtitle */}
          <div className="flex items-center gap-3 mb-2">
            <div className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold text-white flex-shrink-0" style={{ background: '#062B4F' }}>1</div>
            <div className="min-w-0">
              <p className="text-xs font-semibold truncate" style={{ color: '#062B4F' }}>{t('landing.hero.mockup.requestTitle')}</p>
              <p className="text-xs" style={{ color: '#60758A' }}>{t('landing.hero.mockup.submitted')}</p>
            </div>
          </div>
          {/* Row 2: status + free badge — own row so nothing clips on narrow screens */}
          <div className="flex items-center gap-1.5 pl-11 mb-3">
            <span className="text-xs px-2 py-0.5 rounded-full font-medium whitespace-nowrap" style={{ background: '#EAF9F7', color: '#10A6A6' }}>{t('status.under_review')}</span>
            <span className="text-[10px] px-2 py-0.5 rounded-full font-semibold whitespace-nowrap" style={{ background: '#FFF8E6', color: '#B07D00' }}>{t('landing.hero.mockup.free')}</span>
          </div>
          <div className="flex gap-2">
            <div className="h-1.5 rounded-full flex-1" style={{ background: '#EAF9F7' }} />
            <div className="h-1.5 rounded-full flex-1" style={{ background: '#EAF9F7' }} />
            <div className="h-1.5 rounded-full w-1/2" style={{ background: '#EAF9F7' }} />
          </div>
        </div>

        {/* Step 2 — responses received */}
        <div
          className="rounded-2xl p-5 shadow-md border hasi-step hasi-step-2"
          style={{ background: 'white', borderColor: '#e2e8f0' }}
        >
          <p className="text-xs font-semibold mb-3" style={{ color: '#062B4F' }}>{t('landing.hero.mockup.quotesReceived')}</p>
          {[
            { label: 'Provider A', price: 'AWG 285', rating: '4.9' },
            { label: 'Provider B', price: 'AWG 310', rating: '4.7' },
            { label: 'Provider C', price: 'AWG 260', rating: '4.5' },
          ].map((q, i) => (
            <div key={i} className="flex items-center gap-2 py-2" style={{ borderTop: i > 0 ? '1px solid #f1f5f9' : undefined }}>
              <div className="w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold text-white flex-shrink-0" style={{ background: i === 0 ? '#10A6A6' : '#084C74' }}>
                {q.label.split(' ')[1]}
              </div>
              <span className="text-xs font-medium flex-1" style={{ color: '#062B4F' }}>{q.label}</span>
              <div className="flex items-center gap-1">
                <Star className="h-3 w-3 fill-[#FFB51B] text-[#FFB51B]" />
                <span className="text-xs" style={{ color: '#60758A' }}>{q.rating}</span>
              </div>
              <span className="text-xs font-bold" style={{ color: '#062B4F' }}>{q.price}</span>
            </div>
          ))}
        </div>

        {/* Step 3 — chosen */}
        <div
          className="rounded-2xl p-5 shadow-md border-2 hasi-step hasi-step-3"
          style={{ background: '#EAF9F7', borderColor: '#10A6A6' }}
        >
          <div className="flex items-center gap-3">
            <CheckCircle2 className="h-5 w-5 flex-shrink-0" style={{ color: '#10A6A6' }} />
            <div>
              <p className="text-xs font-bold" style={{ color: '#062B4F' }}>{t('landing.hero.mockup.selected')}</p>
              <p className="text-xs mt-0.5" style={{ color: '#60758A' }}>{t('landing.hero.mockup.selectedSub')}</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// Step connector element
function StepPath({
  number,
  icon: Icon,
  title,
  description,
  isLast,
}: {
  number: number;
  icon: React.ElementType;
  title: string;
  description: string;
  isLast?: boolean;
}) {
  return (
    <div className="flex flex-col items-center text-center relative">
      <div
        className="w-16 h-16 rounded-2xl flex items-center justify-center mb-4 shadow-sm"
        style={{ background: '#EAF9F7' }}
      >
        <Icon className="h-7 w-7" style={{ color: '#10A6A6' }} />
      </div>
      <div
        className="w-9 h-9 rounded-full flex items-center justify-center text-sm font-bold text-white mb-4 -mt-1"
        style={{ background: '#062B4F' }}
      >
        {number}
      </div>
      <h3 className="font-display text-lg font-bold mb-2" style={{ color: '#062B4F' }}>{title}</h3>
      <p className="text-sm leading-relaxed max-w-[200px]" style={{ color: '#60758A' }}>{description}</p>

      {/* Connector line (hidden on last step and on small screens) */}
      {!isLast && (
        <div
          className="hidden md:block absolute top-8 left-[calc(50%+2.5rem)] w-[calc(100%-5rem)] h-px"
          style={{
            background: 'linear-gradient(to right, #10A6A6, #EAF9F7)',
          }}
        />
      )}
    </div>
  );
}

export default function LandingPage() {
  const { t, lang } = useI18n();
  const { data: categories, isLoading } = useListCategories();
  const { data: recentReviewsData } = useGetRecentReviews();

  return (
    <div className="min-h-screen flex flex-col" style={{ background: '#FCFBF8' }}>
      <PageHead
        title="Hasi Aruba | Maintenance Professionals in Aruba"
        description="Submit a maintenance request and receive options from local professionals for handyman work, AC service, plumbing, electrical work, property maintenance, and more."
        canonical="https://hasiaruba.com/"
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(ORG_SCHEMA) }}
      />
      <Header />

      <main className="flex-1">
        {/* ── Hero ── */}
        <section style={{ background: 'linear-gradient(135deg, #F6F1E8 0%, #EAF9F7 60%, #FCFBF8 100%)' }} className="relative overflow-hidden">
          {/* Subtle dot-grid background texture */}
          <div aria-hidden className="absolute inset-0 pointer-events-none" style={{ opacity: 0.04 }}>
            <svg width="100%" height="100%" xmlns="http://www.w3.org/2000/svg">
              <defs>
                <pattern id="hero-grid" width="32" height="32" patternUnits="userSpaceOnUse">
                  <circle cx="1" cy="1" r="1" fill="#062B4F" />
                </pattern>
              </defs>
              <rect width="100%" height="100%" fill="url(#hero-grid)" />
            </svg>
          </div>
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-20 lg:py-24">
            <div className="grid lg:grid-cols-2 gap-6 sm:gap-10 lg:gap-16 items-center">
              {/* Left copy */}
              <div>
                <span
                  className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold mb-6"
                  style={{ background: '#EAF9F7', color: '#10A6A6' }}
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-[#10A6A6]" />
                  {t('landing.hero.label')}
                </span>

                <h1 className="font-display text-4xl sm:text-5xl lg:text-6xl font-bold leading-tight mb-4" style={{ color: '#062B4F' }}>
                  {t('landing.hero.headline')}
                </h1>

                <p className="text-lg sm:text-xl mb-3 font-semibold" style={{ color: '#10A6A6' }}>
                  {t('landing.hero.title')}
                </p>

                {/* Description — short on mobile, full on sm+ */}
                <p className="block sm:hidden text-base mb-6 leading-relaxed" style={{ color: '#60758A' }}>
                  Describe the job, compare local professionals, and choose who works for you.
                </p>
                <p className="hidden sm:block text-base sm:text-lg mb-6 leading-relaxed" style={{ color: '#60758A' }}>
                  {t('landing.hero.subtitle')}
                </p>

                {/* Service indicator pills — desktop only */}
                <div className="hidden sm:flex flex-wrap gap-2 mb-6">
                  {[
                    { icon: '🔨', label: 'Handyman' },
                    { icon: '❄️', label: 'Air Conditioning' },
                    { icon: '🔧', label: 'Plumbing' },
                    { icon: '⚡', label: 'Electrical' },
                  ].map((s) => (
                    <span key={s.label} className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium" style={{ background: 'rgba(6,43,79,0.06)', color: '#062B4F' }}>
                      {s.icon} {s.label}
                    </span>
                  ))}
                </div>

                <div className="flex flex-col sm:flex-row gap-3 mb-6">
                  <Link href="/request">
                    <Button
                      size="lg"
                      className="w-full sm:w-auto gap-2 text-base h-12 px-8 font-semibold shadow-md"
                      style={{ background: '#10A6A6' }}
                    >
                      {t('cta.requestService')}
                      <ArrowRight className="h-5 w-5" />
                    </Button>
                  </Link>
                  {/* Apply as Provider — desktop only; available in mobile menu */}
                  <Link href="/apply" className="hidden sm:inline-flex">
                    <Button
                      size="lg"
                      variant="outline"
                      className="w-full sm:w-auto text-sm h-11 px-6 font-medium"
                      style={{ borderColor: 'rgba(16,166,166,0.45)', color: '#10A6A6', background: 'rgba(16,166,166,0.06)' }}
                    >
                      {t('cta.applyProvider')}
                    </Button>
                  </Link>
                </div>

                {/* Trust line + Made for Aruba — desktop only */}
                <div className="hidden sm:block">
                  <p className="text-xs" style={{ color: '#60758A' }}>
                    {t('landing.hero.trustLine')}
                  </p>
                  <div className="flex items-center gap-1.5 mt-3">
                    <svg
                      viewBox="0 0 42 18"
                      className="w-7 h-3 flex-shrink-0"
                      xmlns="http://www.w3.org/2000/svg"
                      aria-hidden
                    >
                      <path
                        d="M 4,9 C 5,6 8,4 11,3 C 14,2 18,1.5 21,1.5 C 25,1.5 29,2.5 32,4.5 C 35,6.5 37,9 37.5,11 C 38,13 36,14.5 33,14.5 C 29,14.5 24,13 19.5,11.5 C 14,10 8,10 5.5,10.5 C 3.5,11 3.2,11 4,9 Z"
                        fill="none"
                        stroke="#10A6A6"
                        strokeWidth="1.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                    <span className="text-xs font-medium" style={{ color: '#10A6A6', opacity: 0.75 }}>Made for Aruba</span>
                  </div>
                </div>

                {/* Canva hero illustration — uncomment and replace src when ready
                <img
                  src="/hero-illustration.webp"
                  alt=""
                  loading="lazy"
                  width={480}
                  height={320}
                  className="mt-6 w-full max-w-sm rounded-2xl"
                />
                */}
              </div>

              {/* Right — illustrated mockup */}
              <div className="flex flex-col items-center lg:items-end">
                <HeroMockup t={t} />
              </div>
            </div>
          </div>

          {/* Wave transition */}
          <div className="w-full overflow-hidden leading-none" style={{ marginBottom: '-1px' }}>
            <svg viewBox="0 0 1440 60" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg" className="w-full h-12">
              <path d="M0,30 C360,60 1080,0 1440,30 L1440,60 L0,60 Z" fill="#FCFBF8" />
            </svg>
          </div>
        </section>

        {/* ── How It Works ── */}
        <section className="py-20 sm:py-28" style={{ background: '#FCFBF8' }}>
          <div className="container mx-auto px-4 sm:px-6 lg:px-8">
            <div className="text-center mb-14">
              <h2 className="font-display text-3xl sm:text-4xl font-bold mb-3" style={{ color: '#062B4F' }}>
                {t('nav.howItWorks')}
              </h2>
              <p className="text-base" style={{ color: '#60758A' }}>{t('landing.howitworks.subtitle')}</p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-10 lg:gap-6 max-w-4xl mx-auto relative">
              <StepPath number={1} icon={FileText} title={t('landing.step1.title')} description={t('landing.step1.text')} />
              <StepPath number={2} icon={MessageSquare} title={t('landing.step2.title')} description={t('landing.step2.text')} />
              <StepPath number={3} icon={CheckCircle2} title={t('landing.step3.title')} description={t('landing.step3.text')} isLast />
            </div>
          </div>
        </section>

        {/* Wave */}
        <div className="w-full overflow-hidden leading-none" style={{ background: '#FCFBF8', marginBottom: '-1px' }}>
          <svg viewBox="0 0 1440 50" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg" className="w-full h-10">
            <path d="M0,0 C480,50 960,0 1440,25 L1440,50 L0,50 Z" fill="#F6F1E8" />
          </svg>
        </div>

        {/* ── Service Categories ── */}
        <section className="py-20 sm:py-28" style={{ background: '#F6F1E8' }}>
          <div className="container mx-auto px-4 sm:px-6 lg:px-8">
            <div className="text-center mb-12">
              <h2 className="font-display text-3xl sm:text-4xl font-bold mb-3" style={{ color: '#062B4F' }}>
                {t('nav.services')}
              </h2>
              <p className="text-base" style={{ color: '#60758A' }}>{t('landing.services.subtitle')}</p>
            </div>

            {isLoading ? (
              <div className="grid grid-cols-2 md:grid-cols-3 gap-4 max-w-5xl mx-auto">
                {Array.from({ length: 9 }).map((_, i) => (
                  <div key={i} className={`h-24 rounded-2xl animate-pulse${i === 8 ? ' col-span-2 md:col-span-1' : ''}`} style={{ background: 'rgba(6,43,79,0.06)' }} />
                ))}
              </div>
            ) : (
              // Nine categories: three rows of three; on a phone the odd last card takes the full row.
              <div className="grid grid-cols-2 md:grid-cols-3 gap-4 max-w-5xl mx-auto">
                {categories?.slice(0, 9).map((category, i, shown) => (
                  <Link
                    key={category.id}
                    href={`/request?category=${category.id}`}
                    className={i === shown.length - 1 && shown.length % 2 === 1 ? 'col-span-2 md:col-span-1' : undefined}
                  >
                    <div
                      className="group rounded-2xl p-5 cursor-pointer transition-all hover:shadow-md hover:-translate-y-0.5 h-full flex flex-col"
                      style={{ background: 'white', border: '1.5px solid rgba(16,166,166,0.12)' }}
                    >
                      <span className="text-2xl mb-2">
                        {categoryIcon(category.name)}
                      </span>
                      <p className="font-semibold text-sm leading-snug" style={{ color: '#062B4F' }}>
                        {lang === 'es' ? category.nameEs : category.name}
                      </p>
                      <p className="text-xs mt-1" style={{ color: '#60758A' }}>
                        {categoryDescription(category.id, lang) ?? `${category.subcategories?.length || 0} ${t('landing.services.options')}`}
                      </p>
                    </div>
                  </Link>
                ))}
              </div>
            )}

            <div className="text-center mt-10">
              <Link href="/services">
                <Button
                  variant="outline"
                  size="lg"
                  className="font-semibold"
                  style={{ borderColor: '#062B4F', color: '#062B4F' }}
                >
                  {t('landing.services.viewAll')}
                </Button>
              </Link>
            </div>
          </div>
        </section>

        {/* Wave */}
        <div className="w-full overflow-hidden leading-none" style={{ background: '#F6F1E8', marginBottom: '-1px' }}>
          <svg viewBox="0 0 1440 50" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg" className="w-full h-10">
            <path d="M0,25 C480,0 960,50 1440,0 L1440,50 L0,50 Z" fill="#FCFBF8" />
          </svg>
        </div>

        {/* ── SEO Service Links ── */}
        <section className="py-14 sm:py-20" style={{ background: '#FCFBF8' }}>
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-5xl">
            <div className="text-center mb-8">
              <p className="text-sm font-semibold uppercase tracking-wide mb-2" style={{ color: '#10A6A6' }}>
                Connect with local professionals in Aruba
              </p>
              <h2 className="font-display text-2xl sm:text-3xl font-bold mb-3" style={{ color: '#062B4F' }}>
                Maintenance services on Hasi Aruba
              </h2>
              <p className="text-base max-w-2xl mx-auto" style={{ color: '#60758A' }}>
                Hasi Aruba helps customers and property companies connect with local maintenance professionals in Aruba.
                Submit a request for any of the services below and receive responses from available providers.
              </p>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {SEO_SERVICE_LINKS.map((link) => (
                <Link key={link.href} href={link.href}>
                  <div
                    className="group rounded-2xl p-4 cursor-pointer transition-all hover:shadow-md hover:-translate-y-0.5 flex flex-col items-center text-center gap-2"
                    style={{ background: 'white', border: '1.5px solid rgba(6,43,79,0.07)' }}
                  >
                    <span className="text-2xl">{link.icon}</span>
                    <span className="text-sm font-semibold leading-snug" style={{ color: '#062B4F' }}>{link.label}</span>
                    <ExternalLink className="h-3 w-3 opacity-40" style={{ color: '#10A6A6' }} />
                  </div>
                </Link>
              ))}
            </div>
          </div>
        </section>

        {/* ── Trust ── */}
        <section className="py-20 sm:py-28" style={{ background: '#FCFBF8' }}>
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-5xl">
            <div className="text-center mb-12">
              <h2 className="font-display text-3xl sm:text-4xl font-bold mb-3" style={{ color: '#062B4F' }}>
                {t('landing.trust.title')}
              </h2>
              <p className="text-base max-w-2xl mx-auto" style={{ color: '#60758A' }}>
                {t('landing.trust.text')}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
              {[
                {
                  icon: Lock,
                  title: t('landing.trust.item1.title'),
                  text: t('landing.trust.item1.text'),
                },
                {
                  icon: Eye,
                  title: t('landing.trust.item2.title'),
                  text: t('landing.trust.item2.text'),
                },
                {
                  icon: Mail,
                  title: t('landing.trust.item3.title'),
                  text: t('landing.trust.item3.text'),
                },
                {
                  icon: Star,
                  title: t('landing.trust.item4.title'),
                  text: t('landing.trust.item4.text'),
                },
                {
                  icon: ClipboardList,
                  title: t('landing.trust.item5.title'),
                  text: t('landing.trust.item5.text'),
                },
                {
                  icon: Shield,
                  title: t('landing.trust.item6.title'),
                  text: t('landing.trust.item6.text'),
                },
              ].map((item, i) => {
                const Icon = item.icon;
                return (
                  <div
                    key={i}
                    className="rounded-2xl p-6"
                    style={{ background: '#EAF9F7', border: '1.5px solid rgba(16,166,166,0.15)' }}
                  >
                    <div className="w-10 h-10 rounded-xl flex items-center justify-center mb-3" style={{ background: 'white' }}>
                      <Icon className="h-5 w-5" style={{ color: '#10A6A6' }} />
                    </div>
                    <h3 className="font-semibold text-sm mb-1" style={{ color: '#062B4F' }}>{item.title}</h3>
                    <p className="text-xs leading-relaxed" style={{ color: '#60758A' }}>{item.text}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* ── Provider Promotion ── */}
        <section className="py-20 sm:py-28" style={{ background: '#062B4F' }}>
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-4xl text-center">
            <div className="w-14 h-14 rounded-2xl flex items-center justify-center mx-auto mb-6" style={{ background: 'rgba(16,166,166,0.2)' }}>
              <Wrench className="h-7 w-7" style={{ color: '#10A6A6' }} />
            </div>
            <h2 className="font-display text-3xl sm:text-4xl font-bold mb-4 text-white">
              {t('landing.provider.title')}
            </h2>
            <p className="text-base mb-8 max-w-2xl mx-auto" style={{ color: 'rgba(255,255,255,0.7)' }}>
              {t('landing.provider.text')}
            </p>
            <Link href="/apply">
              <Button
                size="lg"
                className="h-12 px-8 text-base font-semibold"
                style={{ background: '#10A6A6' }}
              >
                {t('landing.provider.cta')}
                <ArrowRight className="h-5 w-5 ml-2" />
              </Button>
            </Link>
          </div>
        </section>

        {/* ── Launch Notice ── */}
        <section className="py-14" style={{ background: '#F6F1E8' }}>
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-3xl text-center">
            <p className="text-sm font-medium" style={{ color: '#60758A' }}>
              {t('landing.launch.notice')}
            </p>
          </div>
        </section>

        {/* ── Reviews ── */}
        <section className="py-20 sm:py-28" style={{ background: '#FCFBF8' }}>
          <div className="container mx-auto px-4 sm:px-6 lg:px-8">
            <h2 className="font-display text-3xl sm:text-4xl font-bold text-center mb-10" style={{ color: '#062B4F' }}>
              {t('landing.reviews.title')}
            </h2>

            {(!recentReviewsData?.reviews?.length) ? (
              /* Empty state */
              <div className="max-w-xl mx-auto">
                <div
                  className="rounded-2xl p-12 text-center border-2 border-dashed"
                  style={{ borderColor: 'rgba(16,166,166,0.25)', background: '#EAF9F7' }}
                >
                  <Star className="h-10 w-10 mx-auto mb-4 opacity-30" style={{ color: '#10A6A6' }} />
                  <p className="text-sm" style={{ color: '#60758A' }}>
                    {t('landing.reviews.empty')}
                  </p>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5 max-w-5xl mx-auto">
                {recentReviewsData.reviews.map((review) => (
                  <div
                    key={review.id}
                    className="rounded-2xl p-5 flex flex-col gap-3 border"
                    style={{ background: 'white', borderColor: '#e2e8f0' }}
                  >
                    {/* Stars + date */}
                    <div className="flex items-center gap-2 flex-wrap">
                      <div className="flex">
                        {Array.from({ length: 5 }).map((_, i) => (
                          <Star
                            key={i}
                            className="h-4 w-4"
                            style={{
                              fill: i < review.overallRating ? '#FFB51B' : 'transparent',
                              color: i < review.overallRating ? '#FFB51B' : '#CBD5E1',
                            }}
                          />
                        ))}
                      </div>
                      <span className="text-xs" style={{ color: '#60758A' }}>
                        {review.createdAt
                          ? new Date(review.createdAt).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })
                          : null}
                      </span>
                      {review.reviewType === 'admin_direct' && (
                        <span
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium"
                          style={{ background: 'rgba(16,166,166,0.1)', color: '#10A6A6', border: '1px solid rgba(16,166,166,0.25)' }}
                        >
                          ✓ {t('providerProfile.verifiedManagedAssignment')}
                        </span>
                      )}
                    </div>

                    {/* Review text */}
                    {review.reviewText && (
                      <p className="text-sm leading-relaxed flex-1 italic" style={{ color: '#444' }}>
                        "{review.reviewText}"
                      </p>
                    )}

                    {/* Provider attribution */}
                    <div className="flex items-center gap-2 pt-1 border-t" style={{ borderColor: '#f1f5f9' }}>
                      <div
                        className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold text-white flex-shrink-0"
                        style={{ background: '#062B4F' }}
                      >
                        {review.providerName?.charAt(0).toUpperCase() ?? '?'}
                      </div>
                      {review.providerSlug ? (
                        <Link href={`/providers/${review.providerSlug}`} className="text-xs font-semibold hover:underline" style={{ color: '#062B4F' }}>
                          {review.providerName}
                        </Link>
                      ) : (
                        <span className="text-xs font-semibold" style={{ color: '#062B4F' }}>{review.providerName}</span>
                      )}
                      {review.reviewType !== 'admin_direct' && review.reviewerFirstName && (
                        <span className="text-xs ml-auto" style={{ color: '#60758A' }}>— {review.reviewerFirstName}</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* ── Final CTA ── */}
        <section className="py-20 sm:py-28 border-t" style={{ background: '#FCFBF8' }}>
          <div className="container mx-auto px-4 sm:px-6 lg:px-8 max-w-3xl text-center">
            <h2 className="font-display text-3xl sm:text-4xl font-bold mb-4" style={{ color: '#062B4F' }}>
              {t('landing.cta.title')}
            </h2>
            <p className="text-base mb-8" style={{ color: '#60758A' }}>
              {t('landing.cta.subtitle')}
            </p>
            <Link href="/request">
              <Button
                size="lg"
                className="gap-2 text-base h-12 px-8 font-semibold shadow-md"
                style={{ background: '#10A6A6' }}
              >
                {t('cta.requestService')}
                <ArrowRight className="h-5 w-5" />
              </Button>
            </Link>
          </div>
        </section>
      </main>

      <Footer />
      {/* Fixed bottom install bar — mobile only, replaces the in-hero install card */}
      <AppInstallBar />
    </div>
  );
}

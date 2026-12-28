/**
 * Shared layout for the service landing pages, on the island kit (components/island/page.tsx).
 * Each page gives its own title, intro, list of jobs and questions; the sections every page
 * shares (how it works, areas, privacy, the closing band) live here, in English and Spanish.
 * The plumbing page (pages/services/plumbing.tsx) borrows the small pieces exported below.
 */
import type { ReactNode } from 'react';
import { Link } from 'wouter';
import { ArrowRight, Check, ClipboardList, ShieldCheck, type LucideIcon } from 'lucide-react';
import { PageHead } from '@/components/PageHead';
import { useI18n } from '@/contexts/i18n-context';
import {
  PublicPage, PageBand, RequestClose, SectionHead, Steps, Faq, Pills,
  WRAP, SECTION, H2, H3, LEAD, ICON_TILE,
} from '@/components/island/page';

/** The visible text of a page in one language. */
export interface SeoPageCopy {
  h1: string;
  intro: string;
  commonTitle?: string;
  commonItems: string[];
  /** Optional block between "how it works" and the questions (see NavyCallout). */
  extra?: ReactNode;
  faqs: Array<{ q: string; a: string }>;
  relatedLinks?: Array<{ href: string; label: string }>;
}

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
  /** Optional block rendered between "how it works" and the questions */
  extra?: ReactNode;
  faqs: Array<{ q: string; a: string }>;
  relatedLinks: Array<{ href: string; label: string }>;
  /** The same content in Spanish. Without it the page shows the English text. */
  es?: SeoPageCopy;
}

export const AREAS = [
  'Noord', 'Palm Beach', 'Oranjestad', 'Santa Cruz', 'Savaneta',
  'Paradera', 'Pos Chiquito', 'San Nicolas', 'Piedra Plat', 'Bubali',
  'Tanki Leendert', 'Dakota', 'Eagle Beach', 'Malmok',
];

const COPY = {
  en: {
    eyebrow: 'Services in Aruba',
    request: 'Submit a request',
    how: 'How it works',
    commonTitle: 'Common jobs and problems covered',
    howTitle: 'How Hasi Aruba works',
    steps: [
      {
        title: 'Submit a request',
        text: 'Describe your job, preferred timeframe, and budget range. Your contact details remain private.',
      },
      {
        title: 'Providers respond',
        text: 'Local professionals on Hasi Aruba review your request and send a quote or inspection offer.',
      },
      {
        title: 'You choose',
        text: 'Compare responses and select the provider that fits. You then talk through Hasi; your phone number is never shared.',
      },
    ],
    quoteTitle: 'Quotation and inspection options',
    quoteText:
      'Depending on the job, providers may offer a fixed quote based on your description, or propose a short on-site inspection to give an accurate price. You set a budget range when submitting, and providers decide whether to respond based on it. No obligation until you accept a quote.',
    trustTitle: 'Your contact details stay private',
    trustText:
      'When you submit a request, your phone number and email address are not shared with any provider. Only after you review responses and select a provider does Hasi Aruba introduce you. You stay in control throughout the process.',
    faqTitle: 'Frequently asked questions',
    areasTitle: 'Areas served in Aruba',
    areasText: 'Providers on Hasi Aruba cover all major areas of the island, including:',
    more: 'and more',
    relatedTitle: 'Related services',
    closeNote: 'Submit a request and receive responses from local professionals in Aruba.',
  },
  es: {
    eyebrow: 'Servicios en Aruba',
    request: 'Enviar una solicitud',
    how: 'Cómo funciona',
    commonTitle: 'Trabajos y problemas más comunes',
    howTitle: 'Cómo funciona Hasi Aruba',
    steps: [
      {
        title: 'Envía una solicitud',
        text: 'Describe el trabajo, cuándo lo necesitas y tu rango de presupuesto. Tus datos de contacto se mantienen privados.',
      },
      {
        title: 'Los proveedores responden',
        text: 'Profesionales locales de Hasi Aruba revisan tu solicitud y te envían una cotización o una propuesta de inspección.',
      },
      {
        title: 'Tú eliges',
        text: 'Compara las respuestas y elige al proveedor que te convenga. Después hablan a través de Hasi; tu número de teléfono nunca se comparte.',
      },
    ],
    quoteTitle: 'Opciones de cotización e inspección',
    quoteText:
      'Según el trabajo, los proveedores pueden ofrecer una cotización fija a partir de tu descripción, o proponer una inspección breve en el lugar para darte un precio exacto. Tú indicas un rango de presupuesto al enviar la solicitud, y los proveedores deciden si responden según ese rango. No tienes ningún compromiso hasta que aceptes una cotización.',
    trustTitle: 'Tus datos de contacto se mantienen privados',
    trustText:
      'Cuando envías una solicitud, tu número de teléfono y tu correo no se comparten con ningún proveedor. Solo después de que revisas las respuestas y eliges a un proveedor, Hasi Aruba los pone en contacto. Tú mantienes el control durante todo el proceso.',
    faqTitle: 'Preguntas frecuentes',
    areasTitle: 'Zonas atendidas en Aruba',
    areasText: 'Los proveedores de Hasi Aruba cubren todas las zonas principales de la isla, entre ellas:',
    more: 'y más',
    relatedTitle: 'Servicios relacionados',
    closeNote: 'Envía una solicitud y recibe respuestas de profesionales locales en Aruba.',
  },
};

// ── Pieces shared with the plumbing page ────────────────────────────────────
/** The hairline between rows on sand and off-white (the same one the kit's Faq uses). */
export const RULE = 'border-[#d5d2c5]';
/** Heading on the left, content on the right on wide screens; stacked below that. */
export const SPLIT = 'grid gap-x-16 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]';

/** Short points as ruled rows with the aqua tick, in up to three columns like the home page's services. */
export function RuledList({ items }: { items: ReactNode[] }) {
  return (
    <ul className="m-0 grid list-none gap-x-11 p-0 sm:grid-cols-2 lg:grid-cols-3">
      {items.map((item, i) => (
        <li key={i} className={`flex items-start gap-3 border-b ${RULE} py-4 text-[16px] font-medium leading-[1.4] text-hasi-navy first:border-t sm:[&:nth-child(2)]:border-t lg:[&:nth-child(3)]:border-t`}>
          <span aria-hidden="true" className="mt-px grid h-[22px] w-[22px] flex-none place-items-center rounded-full bg-hasi-light-aqua text-hasi-aqua-ink">
            <Check strokeWidth={3} className="h-3.5 w-3.5" />
          </span>
          <span className="min-w-0 [overflow-wrap:anywhere]">{item}</span>
        </li>
      ))}
    </ul>
  );
}

/** A short note headed by an icon tile. */
export function Note({ icon: Icon, title, children }: { icon: LucideIcon; title: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-start gap-4">
      <span className={ICON_TILE}><Icon aria-hidden="true" className="h-6 w-6" /></span>
      <div className="min-w-0">
        <h3 className={H3}>{title}</h3>
        <p className="mt-1.5 max-w-[60ch] text-[16px] leading-[1.55] text-[#3E546A]">{children}</p>
      </div>
    </div>
  );
}

/** The one navy call-out card of a page: an icon, a heading, a few lines and one yellow button. */
export function NavyCallout({ icon: Icon, title, text, href, cta, ctaIcon: CtaIcon = ArrowRight, testId }: {
  icon: LucideIcon; title: ReactNode; text: ReactNode; href: string; cta: ReactNode; ctaIcon?: LucideIcon; testId?: string;
}) {
  return (
    <div className="on-navy flex flex-col gap-5 rounded-[22px_22px_22px_6px] bg-hasi-navy p-6 text-white sm:p-9 lg:flex-row lg:items-center lg:gap-9">
      <span aria-hidden="true" className="grid h-12 w-12 flex-none place-items-center rounded-[16px_16px_16px_5px] bg-white/15 text-[#78eee0]">
        <Icon className="h-6 w-6" />
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="font-display text-[clamp(23px,2.3vw,30px)] font-bold leading-[1.12] tracking-[-0.028em] text-white text-balance">{title}</h2>
        <p className="mt-2.5 max-w-[62ch] text-[16px] leading-[1.55] text-[#d6e8f4]">{text}</p>
      </div>
      <Link className="btn btn-yellow w-full flex-none sm:w-auto sm:self-start lg:self-center" href={href} data-testid={testId}>
        {cta}
        <CtaIcon aria-hidden="true" className="h-5 w-5" />
      </Link>
    </div>
  );
}

/** The places providers cover, as quiet pills. */
export function AreaPills({ more }: { more: string }) {
  return <Pills items={[...AREAS, more]} />;
}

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
  h1, intro, commonTitle, commonItems, extra, faqs, relatedLinks, es,
}: SeoPageProps) {
  const { lang } = useI18n();
  const c = COPY[lang];
  // Search engines always get the English text; the page shows the reader's language.
  const structuredData = buildStructuredData(schema, canonical, h1, faqs);

  const spanish = lang === 'es' ? es : undefined;
  const page = {
    h1: spanish?.h1 ?? h1,
    intro: spanish?.intro ?? intro,
    commonTitle: (spanish ? spanish.commonTitle : commonTitle) ?? c.commonTitle,
    commonItems: spanish?.commonItems ?? commonItems,
    extra: spanish?.extra ?? extra,
    faqs: spanish?.faqs ?? faqs,
    relatedLinks: spanish?.relatedLinks ?? relatedLinks,
  };
  // Sections alternate sand and off-white; the optional call-out adds one to the run.
  const tint = 'bg-hasi-off-white';
  const faqTint = page.extra ? tint : '';
  const areasTint = page.extra ? '' : tint;

  return (
    <PublicPage>
      <PageHead title={title} description={description} canonical={canonical} />
      {/* JSON-LD structured data */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData) }}
      />

      <PageBand eyebrow={c.eyebrow} title={page.h1} lede={page.intro}>
        <div className="actions">
          <Link className="btn btn-yellow" href="/request">
            {c.request}
            <ArrowRight aria-hidden="true" className="h-5 w-5" />
          </Link>
          <Link className="btn btn-ghost" href="/how-it-works">{c.how}</Link>
        </div>
      </PageBand>

      {/* Common jobs and problems */}
      <section className={SECTION}>
        <div className={WRAP}>
          <SectionHead title={page.commonTitle} />
          <RuledList items={page.commonItems} />
        </div>
      </section>

      {/* How it works, with the two things people ask next */}
      <section className={`${SECTION} ${tint}`}>
        <div className={WRAP}>
          <SectionHead title={c.howTitle} />
          <Steps items={c.steps} />
          <div className={`mt-12 grid gap-x-16 gap-y-9 border-t ${RULE} pt-10 md:mt-14 md:grid-cols-2 md:pt-12`}>
            <Note icon={ClipboardList} title={c.quoteTitle}>{c.quoteText}</Note>
            <Note icon={ShieldCheck} title={c.trustTitle}>{c.trustText}</Note>
          </div>
        </div>
      </section>

      {/* Page-specific call-out */}
      {page.extra && (
        <section className={SECTION}>
          <div className={WRAP}>{page.extra}</div>
        </section>
      )}

      {/* Questions */}
      <section className={`${SECTION} ${faqTint}`}>
        <div className={`${WRAP} ${SPLIT}`}>
          <SectionHead title={c.faqTitle} className="lg:mb-0 lg:self-start" />
          <Faq items={page.faqs} />
        </div>
      </section>

      {/* Areas served and related services */}
      <section className={`${SECTION} ${areasTint}`}>
        <div className={`${WRAP} grid gap-x-16 gap-y-12 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]`}>
          <div className="min-w-0">
            <h2 className={H2}>{c.areasTitle}</h2>
            <p className={`${LEAD} mb-6 mt-3`}>{c.areasText}</p>
            <AreaPills more={c.more} />
          </div>
          {page.relatedLinks.length > 0 && (
            <nav className="min-w-0" aria-labelledby="related-services">
              <h2 id="related-services" className={H3}>{c.relatedTitle}</h2>
              <ul className={`m-0 mt-4 list-none border-t ${RULE} p-0`}>
                {page.relatedLinks.map((link) => (
                  <li key={link.href} className={`border-b ${RULE}`}>
                    <Link className="text-link w-full justify-between py-3.5" href={link.href}>
                      <span className="min-w-0">{link.label}</span>
                      <ArrowRight aria-hidden="true" className="h-5 w-5 flex-none" />
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          )}
        </div>
      </section>

      <RequestClose note={c.closeNote} />
    </PublicPage>
  );
}

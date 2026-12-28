/**
 * prerender.mjs — Pure-Node.js postbuild prerender script
 *
 * Called once after Vite by pnpm build. Use pnpm test:seo to also test HTTP.
 *
 * Because chrome-headless requires system glib libraries not available in the
 * Replit NixOS environment, we use a dependency-free HTML injection approach:
 *
 *  1. Read the built dist/public/index.html (the SPA shell).
 *  2. For each public route, inject the known static head tags
 *     (title, description, canonical, robots, og:*, twitter:*).
 *  3. Write English and Spanish HTML and the route list used by serve.mjs.
 *
 * The initial root also receives a small semantic summary from
 * crawler-content.mjs. The React app uses createRoot and replaces this summary
 * during startup, while crawlers can understand the page without JavaScript.
 */

import path    from 'path';
import fs      from 'fs/promises';
import spanish from '../src/lib/seo-es.json' with { type: 'json' };
import { CRAWLER_CONTENT, CRAWLER_DISCOVERY_LINKS } from './crawler-content.mjs';

const ARTIFACT_DIR = path.resolve(import.meta.dirname, '..');
const OUT_DIR      = path.resolve(ARTIFACT_DIR, 'dist', 'public');
const SITE         = 'https://hasiaruba.com';
const SITE_NAME    = 'Hasi Aruba';

/** Static per-route head metadata — must mirror the values passed to <PageHead> in each page. */
export const ROUTES = [
  {
    path: '/',
    title: `${SITE_NAME} | Maintenance Professionals in Aruba`,
    description:
      'Submit a maintenance request and receive options from local professionals for handyman work, AC service, plumbing, electrical work, property maintenance, and more.',
    canonical: `${SITE}/`,
    robots: 'index, follow',
    schema: {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'Organization',
          '@id': `${SITE}/#organization`,
          name: SITE_NAME,
          url: `${SITE}/`,
          description: 'Hasi Aruba helps customers and property companies connect with local maintenance professionals in Aruba.',
          areaServed: { '@type': 'Place', name: 'Aruba' },
          contactPoint: { '@type': 'ContactPoint', contactType: 'customer support', url: `${SITE}/contact` },
        },
        {
          '@type': 'WebSite',
          '@id': `${SITE}/#website`,
          name: SITE_NAME,
          url: `${SITE}/`,
          inLanguage: ['en-AW', 'es-AW'],
          publisher: { '@id': `${SITE}/#organization` },
        },
      ],
    },
  },
  {
    path: '/how-it-works',
    title: `How Hasi Aruba Works | Submit a Maintenance Request in Aruba`,
    description:
      'See how to submit a maintenance request, receive responses from local professionals, and choose the right provider for your job.',
    canonical: `${SITE}/how-it-works`,
    robots: 'index, follow',
    schema: {
      '@context': 'https://schema.org',
      '@type': 'HowTo',
      name: 'How to submit a maintenance request on Hasi Aruba',
      description: 'Submit a maintenance request, receive responses from local professionals in Aruba, and choose the right provider.',
      step: [
        { '@type': 'HowToStep', position: 1, name: 'Submit a request', text: 'Describe your maintenance job, preferred timeframe, and budget range. Your contact details stay private.' },
        { '@type': 'HowToStep', position: 2, name: 'Providers respond', text: 'Local maintenance professionals on Hasi Aruba review your request and respond with a quote or inspection offer.' },
        { '@type': 'HowToStep', position: 3, name: 'You choose', text: 'Compare provider responses and select the one that fits your needs. Only then is your contact information shared.' },
      ],
    },
  },
  {
    path: '/services',
    title: `Browse Maintenance Services in Aruba | ${SITE_NAME}`,
    description:
      'Browse maintenance service categories available in Aruba. Submit a request and connect with local professionals.',
    canonical: `${SITE}/services`,
    robots: 'index, follow',
  },
  {
    path: '/providers',
    title: `Maintenance Providers in Aruba | ${SITE_NAME}`,
    description:
      'Browse verified maintenance professionals in Aruba. Find providers for handyman work, AC service, plumbing, electrical work, and more.',
    canonical: `${SITE}/providers`,
    robots: 'index, follow',
  },
  {
    path: '/about',
    title: `About Hasi Aruba | Maintenance Professionals in Aruba`,
    description:
      'Learn about Hasi Aruba — the platform connecting customers and property companies with local maintenance professionals in Aruba.',
    canonical: `${SITE}/about`,
    robots: 'index, follow',
  },
  {
    path: '/contact',
    title: `Contact ${SITE_NAME}`,
    description:
      'Get in touch with Hasi Aruba via WhatsApp or email. We connect customers and property companies with local maintenance professionals in Aruba.',
    canonical: `${SITE}/contact`,
    robots: 'index, follow',
  },
  {
    path: '/apply',
    title: `Join as a Provider | ${SITE_NAME}`,
    description:
      'Apply to join the Hasi Aruba professional network and connect with customers looking for maintenance services in Aruba.',
    canonical: `${SITE}/apply`,
    robots: 'index, follow',
  },
  {
    path: '/terms',
    title: `Terms of Service | ${SITE_NAME}`,
    description: 'Read the Hasi Aruba terms and conditions for using the platform.',
    canonical: `${SITE}/terms`,
    robots: 'index, follow',
  },
  {
    path: '/privacy',
    title: `Privacy Policy | ${SITE_NAME}`,
    description:
      'Read the Hasi Aruba privacy policy. We are committed to protecting your personal information.',
    canonical: `${SITE}/privacy`,
    robots: 'index, follow',
  },

  // ── Phase 1B SEO landing pages ──────────────────────────────────────────────
  {
    path: '/maintenance-aruba',
    title: `Maintenance Services in Aruba | ${SITE_NAME}`,
    description:
      'Submit a maintenance request in Aruba and receive options from local professionals. Handyman, AC, plumbing, electrical, and more.',
    canonical: `${SITE}/maintenance-aruba`,
    robots: 'index, follow',
    schema: { '@context': 'https://schema.org', '@type': 'Service', name: 'Maintenance Services in Aruba', description: 'Hasi Aruba connects customers and property companies with local maintenance professionals in Aruba.', provider: { '@type': 'Organization', name: SITE_NAME, url: SITE }, areaServed: { '@type': 'Place', name: 'Aruba' }, serviceType: 'Maintenance Services' },
  },
  {
    path: '/handyman-aruba',
    title: `Find a Handyman in Aruba | ${SITE_NAME}`,
    description:
      'Looking for a handyman in Aruba? Submit a request and receive responses from local professionals for odd jobs, furniture assembly, repairs, and more.',
    canonical: `${SITE}/handyman-aruba`,
    robots: 'index, follow',
    schema: { '@context': 'https://schema.org', '@type': 'Service', name: 'Handyman Services in Aruba', description: 'Find a handyman in Aruba. Hasi Aruba connects you with local professionals for repairs, furniture assembly, odd jobs, and more.', provider: { '@type': 'Organization', name: SITE_NAME, url: SITE }, areaServed: { '@type': 'Place', name: 'Aruba' }, serviceType: 'Handyman Services' },
  },
  {
    path: '/ac-repair-aruba',
    title: `AC Service and Repair in Aruba | ${SITE_NAME}`,
    description:
      'Need AC repair or service in Aruba? Submit a request and receive options from local air conditioning professionals.',
    canonical: `${SITE}/ac-repair-aruba`,
    robots: 'index, follow',
    schema: { '@context': 'https://schema.org', '@type': 'Service', name: 'AC Repair and Service in Aruba', description: 'Need AC repair or service in Aruba? Hasi Aruba connects you with local air conditioning professionals.', provider: { '@type': 'Organization', name: SITE_NAME, url: SITE }, areaServed: { '@type': 'Place', name: 'Aruba' }, serviceType: 'Air Conditioning Repair and Service' },
  },
  {
    path: '/services/plumbing',
    title: `Plumbing Services in Aruba | ${SITE_NAME}`,
    description:
      'Request plumbing help in Aruba for drains, leaks, toilets, fixtures, water heaters, and more. Hasi connects you with available local professionals.',
    canonical: `${SITE}/services/plumbing`,
    robots: 'index, follow',
    ogImageKey: 'plumbing-hero',
    schema: {
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'Service', name: 'Plumbing Services in Aruba', description: 'Hasi Aruba helps customers request plumbing service and connect with available local professionals for drains, leaks, toilets, fixtures, and water heaters.', provider: { '@type': 'Organization', name: SITE_NAME, url: SITE }, areaServed: { '@type': 'Place', name: 'Aruba' }, serviceType: 'Plumbing services marketplace', url: `${SITE}/services/plumbing` },
        { '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE}/` }, { '@type': 'ListItem', position: 2, name: 'Services', item: `${SITE}/services` }, { '@type': 'ListItem', position: 3, name: 'Plumbing', item: `${SITE}/services/plumbing` }] },
        { '@type': 'FAQPage', mainEntity: [
          { '@type': 'Question', name: 'How do I find a plumber in Aruba?', acceptedAnswer: { '@type': 'Answer', text: 'Submit a plumbing request through Hasi with the issue, area, and any helpful photos or videos. Available local professionals can respond, and you decide who to work with.' } },
          { '@type': 'Question', name: 'Can I request drain cleaning through Hasi?', acceptedAnswer: { '@type': 'Answer', text: 'Yes. You can request help for slow, clogged, or recurring drain problems and share details that help a professional understand the job.' } },
          { '@type': 'Question', name: 'Can I request urgent plumbing help?', acceptedAnswer: { '@type': 'Answer', text: 'Yes. Mark the request as urgent so available professionals can identify it as a priority request. Availability and response times are not guaranteed.' } },
        ] },
      ],
    },
  },
  {
    path: '/plumbing-aruba',
    title: `Plumbing Services in Aruba | ${SITE_NAME}`,
    description:
      'Request plumbing help in Aruba for drains, leaks, toilets, fixtures, water heaters, and more. Hasi connects you with available local professionals.',
    canonical: `${SITE}/services/plumbing`,
    robots: 'noindex, nofollow',
    ogImageKey: 'plumbing-hero',
  },
  {
    path: '/electrical-services-aruba',
    title: `Electrical Services in Aruba | ${SITE_NAME}`,
    description:
      'Need an electrician in Aruba? Submit a request and receive responses from local electrical professionals for wiring, outlets, breaker issues, lighting, and more.',
    canonical: `${SITE}/electrical-services-aruba`,
    robots: 'index, follow',
    schema: { '@context': 'https://schema.org', '@type': 'Service', name: 'Electrical Services in Aruba', description: 'Hasi Aruba connects customers with local electricians in Aruba for wiring, outlets, breaker issues, lighting, and safety checks.', provider: { '@type': 'Organization', name: SITE_NAME, url: SITE }, areaServed: { '@type': 'Place', name: 'Aruba' }, serviceType: 'Electrical Services' },
  },
  {
    path: '/property-maintenance-aruba',
    title: `Property Maintenance in Aruba | ${SITE_NAME}`,
    description:
      'Hasi Aruba connects property owners and managers with maintenance professionals. Handyman, AC, plumbing, electrical, cleaning, and more.',
    canonical: `${SITE}/property-maintenance-aruba`,
    robots: 'index, follow',
    schema: { '@context': 'https://schema.org', '@type': 'Service', name: 'Property Maintenance in Aruba', description: 'Hasi Aruba connects property owners and managers with maintenance professionals in Aruba.', provider: { '@type': 'Organization', name: SITE_NAME, url: SITE }, areaServed: { '@type': 'Place', name: 'Aruba' }, serviceType: 'Property Maintenance Services' },
  },
  {
    path: '/vacation-rental-maintenance-aruba',
    title: `Vacation Rental Maintenance in Aruba | ${SITE_NAME}`,
    description:
      'Hasi Aruba helps vacation rental managers coordinate maintenance between guest stays in Aruba — AC, plumbing, appliance repair, and more.',
    canonical: `${SITE}/vacation-rental-maintenance-aruba`,
    robots: 'index, follow',
    schema: { '@context': 'https://schema.org', '@type': 'Service', name: 'Vacation Rental Maintenance in Aruba', description: 'Hasi Aruba and Hasi Direct help vacation rental managers coordinate maintenance between guest stays in Aruba.', provider: { '@type': 'Organization', name: SITE_NAME, url: SITE }, areaServed: { '@type': 'Place', name: 'Aruba' }, serviceType: 'Vacation Rental Maintenance' },
  },
  {
    path: '/hasi-direct',
    title: `Hasi Direct | Organized Property Maintenance in Aruba`,
    description:
      'Hasi Direct is an organized maintenance solution for property management companies in Aruba. Track assignments, manage invoices, and coordinate providers.',
    canonical: `${SITE}/hasi-direct`,
    robots: 'index, follow',
    schema: { '@context': 'https://schema.org', '@type': 'Service', name: 'Hasi Direct — Organized Property Maintenance in Aruba', description: 'Hasi Direct is an organized maintenance solution for property management companies in Aruba. Track assignments, invoices, and providers in one platform.', provider: { '@type': 'Organization', name: SITE_NAME, url: SITE }, areaServed: { '@type': 'Place', name: 'Aruba' } },
  },
  {
    path: '/for-providers',
    title: `Join Hasi Aruba as a Provider | Maintenance Professionals in Aruba`,
    description:
      'Work with Hasi Aruba as a maintenance professional in Aruba. Receive relevant job requests, submit quotes, and build your client base.',
    canonical: `${SITE}/for-providers`,
    robots: 'index, follow',
    schema: { '@context': 'https://schema.org', '@type': 'Organization', name: SITE_NAME, url: SITE, description: 'Hasi Aruba connects maintenance professionals with customers and property companies in Aruba.', areaServed: { '@type': 'Place', name: 'Aruba' } },
  },
];

// ── Helpers ────────────────────────────────────────────────────────────────────

function escapeHtml(str) {
  return str.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function renderCrawlerBody(route) {
  const content = CRAWLER_CONTENT[route.path];
  if (!content) {
    throw new Error(`Missing crawler content for prerender route: ${route.path}`);
  }

  const renderLink = ({ href, label }) =>
    `<a href="${escapeHtml(href)}">${escapeHtml(label)}</a>`;
  const renderSection = (section) => {
    const paragraphs = (section.paragraphs ?? [])
      .map((paragraph) => `<p>${escapeHtml(paragraph)}</p>`)
      .join('');
    const list = section.list?.length
      ? `<ul>${section.list.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`
      : '';
    const links = section.links?.length
      ? `<nav aria-label="${escapeHtml(section.heading)}"><ul>${section.links
          .map((link) => `<li>${renderLink(link)}</li>`)
          .join('')}</ul></nav>`
      : '';
    return `<section><h2>${escapeHtml(section.heading)}</h2>${paragraphs}${list}${links}</section>`;
  };
  const discoveryLinks = CRAWLER_DISCOVERY_LINKS
    .map((link) => `<li>${renderLink(link)}</li>`)
    .join('');

  return `<header><nav aria-label="Primary navigation"><ul>
    <li>${renderLink({ href: '/', label: 'Hasi Aruba' })}</li>
    <li>${renderLink({ href: '/services', label: 'Maintenance services' })}</li>
    <li>${renderLink({ href: '/providers', label: 'Maintenance providers' })}</li>
    <li>${renderLink({ href: '/how-it-works', label: 'How it works' })}</li>
    <li>${renderLink({ href: '/contact', label: 'Contact Hasi Aruba' })}</li>
  </ul></nav></header>
  <main><h1>${escapeHtml(content.h1)}</h1><p>${escapeHtml(content.intro)}</p>
    ${content.sections.map(renderSection).join('')}
    <section><h2>Explore Hasi Aruba</h2><nav aria-label="Hasi Aruba public pages"><ul>${discoveryLinks}</ul></nav></section>
  </main>`;
}

/**
 * Build the per-route <head> tag block and insert it before </head>.
 * The index.html shell intentionally omits these tags so React 19's native
 * metadata hoisting manages them at runtime without creating duplicates.
 * The prerender script adds them as static HTML for crawlers, including
 * JSON-LD structured data so bots receive it without executing JavaScript.
 */
function injectHead(shell, { title, description, canonical, robots, schema, ogImage }, lang = 'en') {
  const english = canonical;
  const es = english + '?lang=es';
  if (lang === 'es') canonical = es;
  const tags = [
    `    <title>${escapeHtml(title)}</title>`,
    `    <meta name="robots" content="${escapeHtml(robots)}" />`,
    description
      ? `    <meta name="description" content="${escapeHtml(description)}" />`
      : '',
    canonical
      ? `    <link rel="canonical" href="${escapeHtml(canonical)}" />`
      : '',
    `    <link rel="alternate" hreflang="en" href="${english}" />`,
    `    <link rel="alternate" hreflang="es" href="${es}" />`,
    // Open Graph
    `    <meta property="og:site_name" content="${SITE_NAME}" />`,
    `    <meta property="og:title" content="${escapeHtml(title)}" />`,
    `    <meta property="og:type" content="website" />`,
    `    <meta property="og:locale" content="${lang}_AW" />`,
    `    <meta property="og:locale:alternate" content="${lang === 'es' ? 'en' : 'es'}_AW" />`,
    description
      ? `    <meta property="og:description" content="${escapeHtml(description)}" />`
      : '',
    canonical
      ? `    <meta property="og:url" content="${escapeHtml(canonical)}" />`
      : '',
    ogImage
      ? `    <meta property="og:image" content="${escapeHtml(ogImage)}" />`
      : '',
    // Twitter / X
    `    <meta name="twitter:card" content="summary_large_image" />`,
    `    <meta name="twitter:title" content="${escapeHtml(title)}" />`,
    canonical
      ? `    <meta name="twitter:url" content="${escapeHtml(canonical)}" />`
      : '',
    description
      ? `    <meta name="twitter:description" content="${escapeHtml(description)}" />`
      : '',
    ogImage
      ? `    <meta name="twitter:image" content="${escapeHtml(ogImage)}" />`
      : '',
    // JSON-LD structured data — injected inline so crawlers receive it without JS
    schema
      ? `    <script type="application/ld+json">${JSON.stringify(schema)}</script>`
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  // Insert before </head>
  return shell.replace('<html lang="en">', `<html lang="${lang}">`)
    .replace('</head>', `${tags}\n  </head>`);
}

function injectBody(shell, route) {
  const crawlerBody = renderCrawlerBody(route);
  const root = '<div id="root"></div>';
  if (!shell.includes(root)) {
    throw new Error('Built HTML shell is missing the empty #root element.');
  }
  return shell.replace(
    root,
    `<div id="root" data-prerendered-content="true">${crawlerBody}</div>`,
  );
}

async function resolveOgImage(key) {
  if (!key) return undefined;

  const prefixes = {
    'plumbing-hero': 'hasi-plumbing-aruba-drain-cleaning-hero_1787575251198',
  };
  const prefix = prefixes[key];
  if (!prefix) return undefined;

  const assetDirectory = path.join(OUT_DIR, 'assets');
  const files = await fs.readdir(assetDirectory);
  const asset = files.find((file) => file.startsWith(prefix));
  return asset ? `${SITE}/assets/${asset}` : undefined;
}

// ── Main ───────────────────────────────────────────────────────────────────────

async function main() {
  // Verify dist exists
  const shellPath = path.join(OUT_DIR, 'index.html');
  let shell;
  try {
    shell = await fs.readFile(shellPath, 'utf-8');
  } catch {
    console.error('❌  dist/public/index.html not found. Run `pnpm build` first.');
    process.exit(1);
  }

  const results = [];

  // Only real client routes should receive a successful SPA response.
  const app = await fs.readFile(path.join(ARTIFACT_DIR, 'src/App.tsx'), 'utf8');
  const paths = Array.from(app.matchAll(/<Route\s+path="([^"]+)"/g), match => match[1]);
  const clientRoutes = paths.filter(p => !ROUTES.some(r => r.path === p));
  const pages = ROUTES.map(r => r.path);
  if (!clientRoutes.includes('/request') || !pages.every(p => paths.includes(p))) {
    throw new Error('Web route manifest does not match App.tsx');
  }
  await fs.writeFile(path.join(OUT_DIR, '../routes.json'), JSON.stringify({ pages, clientRoutes }));
  const privateShell = shell.replace('</head>', '<meta name="robots" content="noindex, nofollow" /></head>');
  await fs.writeFile(path.join(OUT_DIR, '../app.html'), privateShell);
  await fs.writeFile(path.join(OUT_DIR, '../404.html'), privateShell
    .replace('</head>', '<title>Page Not Found | Hasi Aruba</title></head>')
    .replace('<div id="root"></div>', '<div id="root"><main><h1>Page not found</h1><a href="/">Hasi Aruba</a></main></div>'));

  for (const route of ROUTES) {
    const ogImage = await resolveOgImage(route.ogImageKey);
    const routeWithAssets = { ...route, ogImage };
    const html = injectBody(injectHead(shell, routeWithAssets), routeWithAssets);

    // Write path:
    //   '/'       → dist/public/index.html  (replaces the original shell for the root)
    //   '/about'  → dist/public/about/index.html
    const outPath =
      route.path === '/'
        ? path.join(OUT_DIR, 'index.html')
        : path.join(OUT_DIR, route.path.replace(/^\//, ''), 'index.html');

    await fs.mkdir(path.dirname(outPath), { recursive: true });
    await fs.writeFile(outPath, html, 'utf-8');

    const copy = spanish[new URL(route.canonical).pathname];
    if (!copy) throw new Error(`Missing Spanish metadata for ${route.path}`);
    const esHead = injectHead(shell, { ...routeWithAssets, ...copy, schema: undefined }, 'es');
    const esBody = `<main><h1>${escapeHtml(copy.title.split(' | ')[0])}</h1><p>${escapeHtml(copy.description)}</p>
      <nav><a href="/?lang=es">Hasi Aruba</a> <a href="/services?lang=es">Servicios</a> <a href="/contact?lang=es">Contacto</a></nav></main>`;
    const esPath = path.join(OUT_DIR, '../es', route.path, 'index.html');
    await fs.mkdir(path.dirname(esPath), { recursive: true });
    await fs.writeFile(esPath, esHead.replace('<div id="root"></div>',
      `<div id="root" data-prerendered-content="true">${esBody}</div>`));

    // Verify injected tags are present in the written file
    const hasTitle       = html.includes(`<title>${escapeHtml(route.title)}</title>`);
    const hasDescription = html.includes(escapeHtml(route.description));
    const hasCanonical   = html.includes(escapeHtml(route.canonical));
    const hasRobots      = html.includes(`content="${route.robots}"`);
    const hasBody         = html.includes(`data-prerendered-content="true"`) &&
      html.includes(`<h1>${escapeHtml(CRAWLER_CONTENT[route.path].h1)}</h1>`);

    const ok = hasTitle && hasDescription && hasCanonical && hasRobots && hasBody;
    results.push({ route: route.path, ok, hasTitle, hasDescription, hasCanonical, hasRobots, hasBody });

    const status = ok ? '✅' : '❌';
    console.log(
      `${status}  ${route.path.padEnd(25)} title=${hasTitle} desc=${hasDescription} canonical=${hasCanonical} robots=${hasRobots} body=${hasBody}`,
    );
  }

  const passed = results.filter((r) => r.ok).length;
  const failed  = results.length - passed;
  console.log(`\nPrerender complete: ${passed}/${results.length} routes OK, ${failed} failed`);

  if (failed > 0) {
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.join(ARTIFACT_DIR, 'scripts', 'prerender.mjs')) {
  main().catch((err) => {
    console.error('Fatal:', err);
    process.exit(1);
  });
}

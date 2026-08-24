/**
 * prerender.mjs — Pure-Node.js postbuild prerender script
 *
 * Usage (after `pnpm build`):
 *   node scripts/prerender.mjs
 *
 * Or use the combined npm script:
 *   pnpm build:prerender
 *
 * Because chrome-headless requires system glib libraries not available in the
 * Replit NixOS environment, we use a dependency-free HTML injection approach:
 *
 *  1. Read the built dist/public/index.html (the SPA shell).
 *  2. For each public route, inject the known static head tags
 *     (title, description, canonical, robots, og:*, twitter:*).
 *  3. Write the modified HTML to dist/public/<route>/index.html.
 *
 * This is correct and sufficient for Phase 1A: all page-specific head tags are
 * static strings defined in PageHead calls inside each component.  Body content
 * is the same SPA shell (shows loading state until JS hydrates), which is fine —
 * Googlebot reads the server-sent HEAD on the first request and re-visits with
 * JavaScript to index body content.
 *
 * Phase 1B (static SEO landing pages) can use a full render server (vite-plugin-ssr
 * or a custom express+renderToString setup) for body content too.
 */

import path    from 'path';
import fs      from 'fs/promises';

const ARTIFACT_DIR = path.resolve(import.meta.dirname, '..');
const OUT_DIR      = path.resolve(ARTIFACT_DIR, 'dist', 'public');
const SITE         = 'https://hasiaruba.com';
const SITE_NAME    = 'Hasi Aruba';

/** Static per-route head metadata — must mirror the values passed to <PageHead> in each page. */
const ROUTES = [
  {
    path: '/',
    title: `${SITE_NAME} | Maintenance Professionals in Aruba`,
    description:
      'Submit a maintenance request and receive options from local professionals for handyman work, AC service, plumbing, electrical work, property maintenance, and more.',
    canonical: `${SITE}/`,
    robots: 'index, follow',
    schema: {
      '@context': 'https://schema.org',
      '@type': 'Organization',
      name: 'Hasi Aruba',
      url: SITE,
      description: 'Hasi Aruba helps customers and property companies connect with local maintenance professionals in Aruba.',
      areaServed: { '@type': 'Place', name: 'Aruba' },
      contactPoint: { '@type': 'ContactPoint', contactType: 'customer support', url: `${SITE}/contact` },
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
    title: `Maintenance Services in Aruba | ${SITE_NAME}`,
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
    robots: 'noindex, follow',
    ogImageKey: 'plumbing-hero',
  },
  {
    path: '/electrical-services-aruba',
    title: `Electrical Services in Aruba | ${SITE_NAME}`,
    description:
      'Need an electrician in Aruba? Submit a request and receive responses from local electrical professionals for wiring, outlets, breaker issues, and more.',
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
    title: `Vacation Rental Maintenance in Aruba | Hasi Direct`,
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

/**
 * Build the per-route <head> tag block and insert it before </head>.
 * The index.html shell intentionally omits these tags so React 19's native
 * metadata hoisting manages them at runtime without creating duplicates.
 * The prerender script adds them as static HTML for crawlers, including
 * JSON-LD structured data so bots receive it without executing JavaScript.
 */
function injectHead(shell, { title, description, canonical, robots, schema, ogImage }) {
  const tags = [
    `    <title>${escapeHtml(title)}</title>`,
    `    <meta name="robots" content="${escapeHtml(robots)}" />`,
    description
      ? `    <meta name="description" content="${escapeHtml(description)}" />`
      : '',
    canonical
      ? `    <link rel="canonical" href="${escapeHtml(canonical)}" />`
      : '',
    // Open Graph
    `    <meta property="og:title" content="${escapeHtml(title)}" />`,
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
  return shell.replace('</head>', `${tags}\n  </head>`);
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

  for (const route of ROUTES) {
    const ogImage = await resolveOgImage(route.ogImageKey);
    const routeWithAssets = { ...route, ogImage };
    const html = injectHead(shell, routeWithAssets);

    // Write path:
    //   '/'       → dist/public/index.html  (replaces the original shell for the root)
    //   '/about'  → dist/public/about/index.html
    const outPath =
      route.path === '/'
        ? path.join(OUT_DIR, 'index.html')
        : path.join(OUT_DIR, route.path.replace(/^\//, ''), 'index.html');

    await fs.mkdir(path.dirname(outPath), { recursive: true });
    await fs.writeFile(outPath, html, 'utf-8');

    // Verify injected tags are present in the written file
    const hasTitle       = html.includes(`<title>${escapeHtml(route.title)}</title>`);
    const hasDescription = html.includes(escapeHtml(route.description));
    const hasCanonical   = html.includes(escapeHtml(route.canonical));
    const hasRobots      = html.includes(`content="${route.robots}"`);

    const ok = hasTitle && hasDescription && hasCanonical;
    results.push({ route: route.path, ok, hasTitle, hasDescription, hasCanonical, hasRobots });

    const status = ok ? '✅' : '❌';
    console.log(
      `${status}  ${route.path.padEnd(25)} title=${hasTitle} desc=${hasDescription} canonical=${hasCanonical} robots=${hasRobots}`,
    );
  }

  const passed = results.filter((r) => r.ok).length;
  const failed  = results.length - passed;
  console.log(`\nPrerender complete: ${passed}/${results.length} routes OK, ${failed} failed`);

  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Fatal:', err);
  process.exit(1);
});

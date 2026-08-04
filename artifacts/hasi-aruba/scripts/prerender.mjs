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
  },
  {
    path: '/how-it-works',
    title: `How Hasi Aruba Works | Maintenance Requests in Aruba`,
    description:
      'See how to submit a maintenance request, receive responses from local professionals, and choose the right provider for your job.',
    canonical: `${SITE}/how-it-works`,
    robots: 'index, follow',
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
];

// ── Helpers ────────────────────────────────────────────────────────────────────

function escapeHtml(str) {
  return str.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * Build the per-route <head> tag block and insert it before </head>.
 * The index.html shell intentionally omits these tags so React 19's native
 * metadata hoisting manages them at runtime without creating duplicates.
 * The prerender script adds them as static HTML for crawlers.
 */
function injectHead(shell, { title, description, canonical, robots }) {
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
    // Twitter / X
    `    <meta name="twitter:title" content="${escapeHtml(title)}" />`,
    description
      ? `    <meta name="twitter:description" content="${escapeHtml(description)}" />`
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  // Insert before </head>
  return shell.replace('</head>', `${tags}\n  </head>`);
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
    const html = injectHead(shell, route);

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

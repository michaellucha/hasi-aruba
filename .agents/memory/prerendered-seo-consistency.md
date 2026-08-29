---
name: Prerendered SEO consistency
description: Keep crawler-facing static metadata aligned with client routes and sitemap entries.
---

For public Hasi landing pages, update the prerender route metadata whenever changing client-side `PageHead` metadata or a canonical URL. Legacy compatibility paths should be non-indexable and canonicalize to the current public route. Tokenized and private pages must also render page-level `noindex, nofollow`; robots exclusions alone are not an indexing control.

**Why:** Crawlers can receive the prerendered HTML before the SPA runs, so a client-only canonical change can leave an old route indexed with conflicting metadata. A robots disallow can prevent a crawler from seeing a noindex directive and does not prevent indexing from discovered links.

**How to apply:** When adding or moving a public SEO page, verify the page component, sitemap, and prerender output agree on its canonical URL, robots policy, structured data, and social image. Keep indexable titles, descriptions, and canonicals unique. For sensitive dynamic routes, put noindex metadata in an unconditional wrapper that covers loading, error, access-gate, and content branches.
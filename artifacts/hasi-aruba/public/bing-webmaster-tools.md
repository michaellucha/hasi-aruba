# Bing Webmaster Tools — Verification and Sitemap Submission

This document contains everything you need to verify hasiaruba.com in Bing Webmaster Tools and submit the sitemap.

---

## 1. Sign in to Bing Webmaster Tools

Go to: https://www.bing.com/webmasters/home  
Sign in with a Microsoft account (create a free one if you don't have one).

---

## 2. Add your site

Click **Add a site** and enter: `https://hasiaruba.com`

---

## 3. Verify ownership

Bing requires you to prove you own the domain before it accepts the sitemap. Two methods are available — choose one:

### Option A — XML file (recommended)

1. In Bing Webmaster Tools, choose **XML file** as the verification method.
2. Bing will generate a file named something like `BingSiteAuth.xml` and show its exact contents.
3. Save that file to `artifacts/hasi-aruba/public/BingSiteAuth.xml` in this project with the content Bing provides.
4. Redeploy the site so the file is served at `https://hasiaruba.com/BingSiteAuth.xml`.
5. Return to Bing Webmaster Tools and click **Verify**.

### Option B — Meta tag

1. In Bing Webmaster Tools, choose **Meta tag** as the verification method.
2. Bing will give you a tag like `<meta name="msvalidate.01" content="XXXXXXXX">`.
3. Share the `content` value — it can be added to `scripts/prerender.mjs` so it is injected into all prerendered pages, then redeploy.
4. Return to Bing Webmaster Tools and click **Verify**.

---

## 4. Submit the sitemap

After verification, go to **Sitemaps** in the left sidebar.

Enter the following URL and click **Submit**:

```
https://hasiaruba.com/sitemap.xml
```

The sitemap currently contains **18 URLs**:

### Core pages
- https://hasiaruba.com/
- https://hasiaruba.com/how-it-works
- https://hasiaruba.com/services
- https://hasiaruba.com/providers
- https://hasiaruba.com/about
- https://hasiaruba.com/contact
- https://hasiaruba.com/apply
- https://hasiaruba.com/terms
- https://hasiaruba.com/privacy

### SEO landing pages
- https://hasiaruba.com/maintenance-aruba
- https://hasiaruba.com/handyman-aruba
- https://hasiaruba.com/ac-repair-aruba
- https://hasiaruba.com/services/plumbing
- https://hasiaruba.com/electrical-services-aruba
- https://hasiaruba.com/property-maintenance-aruba
- https://hasiaruba.com/vacation-rental-maintenance-aruba
- https://hasiaruba.com/hasi-direct
- https://hasiaruba.com/for-providers

Submitting a sitemap does not guarantee indexing or ranking.

---

## 5. IndexNow

IndexNow is already configured on this site. When a public provider profile is approved, updated, or removed from public visibility, the server automatically submits that URL to IndexNow (`https://api.indexnow.org/indexnow`), which notifies Bing (and other participating engines) without waiting for a crawl.

The IndexNow key verification file is served at:
```
https://hasiaruba.com/aca4b7c982dd441ca78732015b8c6033.txt
```

Bing will automatically validate this file when it receives IndexNow submissions from the server.

---

## 6. URLs to inspect individually after verification

Use the **URL Inspection** tool in Bing Webmaster Tools to check these pages first:

1. https://hasiaruba.com/ — homepage
2. https://hasiaruba.com/maintenance-aruba — highest-priority SEO page
3. https://hasiaruba.com/handyman-aruba
4. https://hasiaruba.com/ac-repair-aruba
5. https://hasiaruba.com/how-it-works

For each, confirm: page is indexable, title and description are correct, no crawl errors.

---

## 7. Private routes — never indexed

The following route prefixes are protected and will never appear in the sitemap or be submitted via IndexNow:

| Prefix | Reason |
|--------|--------|
| `/admin/*` | Admin dashboard |
| `/provider/*` | Provider portal |
| `/account/*` | Customer authenticated routes |
| `/org/*` | Property company portal |
| `/api/*` | API endpoints |
| `/request` | Transactional request form |
| `/job/*` | Job detail pages |
| `/invoice/*` | Invoice pages |
| `/quote/*` | Quote pages |
| `/chat/*` | Chat routes |
| `/dashboard/*` | Dashboard routes |
| `/confirm/*` | Email confirmation tokens |
| `/status/*` | Request status (token-based) |
| `/find-request` | Request lookup |
| `/my-requests` | Authenticated customer requests |
| `/anti-bypass` | Internal |
| `/comparison/*` | Comparison pages |
| `/review/*` | Tokenized review pages |
| `/proof/*` | Tokenized work proof pages |

These are excluded both from `sitemap.xml` and from the IndexNow URL allowlist checked in `src/lib/indexnow.ts`.

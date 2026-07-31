---
name: Hasi Aruba credentials and seed
description: Admin login, password hashing scheme, seed-on-startup pattern for Hasi Aruba
---

**Admin credentials (dev):** admin@hasiaruba.com / admin123

**Password hashing:** SHA-256 with site salt (`PASSWORD_SALT` env var, defaults to `"hasi-aruba-salt"`).
Formula: `SHA256("${SALT}:${plaintext}")`. Not bcrypt — fast but acceptable for MVP. Production should switch to bcrypt.

**Seed on startup:** `src/seed-startup.ts` exports `runSeed()`, called from `src/index.ts` in the `app.listen()` callback. Idempotent — checks if tables are empty before inserting.

**What's seeded:** 22 service categories (EN+ES), 12 Aruba areas (EN+ES), admin account, platform settings singleton, 5 pricing tiers.

**Pricing tiers (AWG):**
- 0–149.99: AWG 10 flat
- 150–299.99: AWG 15 flat
- 300–999.99: 10%
- 1000–2499.99: 7.5%
- 2500+: 5% (capped at AWG 500)

**Auth:** Custom JWT (HMAC-SHA256, no external lib). Secret from `JWT_SECRET` env or `SESSION_SECRET`. Tokens expire in 7 days.

**Routes registered at:** `/api/auth`, `/api/categories`, `/api/areas`, `/api/providers`, `/api/requests`, `/api/provider` (authenticated), `/api/admin` (authenticated), `/api/pricing`, `/api/settings`

**Dev email:** No Resend key → emails stored in `email_outbox` DB table. View at `/admin/email-outbox`.

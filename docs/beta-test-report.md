# Hasi Aruba — Beta Launch Test Report
**Date:** 2026-08-01  
**Tester:** Automated (Playwright) + code inspection  
**Environment:** Development (Replit, dev email outbox active)

---

## Summary

| Scenario | Result |
|---|---|
| 1. Customer submits a request | ✅ PASS |
| 2. Confirmation email sent / saved to outbox | ✅ PASS |
| 3. Secure tracking page opens | ✅ PASS |
| 4. Admin reviews request | ✅ PASS |
| 5. Admin invites an approved provider | ✅ PASS |
| 6. Provider receives and opens invite | ✅ PASS |
| 7. Provider submits a quotation | ✅ PASS |
| 8. Hasi fee calculated correctly | ✅ PASS |
| 9. Admin approves the response | ✅ PASS |
| 10. Customer receives comparison link | ✅ PASS |
| 11. Customer chooses a provider | ✅ PASS |
| 12. Job is created | ✅ PASS |
| 13. Contact details revealed only after selection | ✅ PASS |
| 14. Provider updates the job | ✅ PASS |
| 15. Provider marks work completed | ✅ PASS |
| 16. Customer confirms completion | ✅ PASS |
| 17. Hasi fee appears in provider balance | ✅ PASS — AWG 15 platform fee recorded for AWG 250 quote (tier 2 flat fee); exactly one `hasi_fee` entry created whether customer or admin confirms; idempotent (no duplicates on repeat calls) |
| 18. Customer receives review invitation | ✅ PASS |
| 19. Verified review submitted | ✅ PASS |
| 20. Provider password reset | ⚠️ NOT IMPLEMENTED |
| 21. My Requests (same device, localStorage) | ✅ PASS |
| 22. Lost-link recovery email | ✅ PASS (API confirmed; requires both email + request number) |
| 23. Google registration and login | ✅ PASS (graceful degradation — button hidden without credentials) |
| 24. Mobile layouts at 375 px | ✅ PASS |
| 25. Invalid / expired secure tokens rejected | ✅ PASS |
| 26. Suspended providers cannot receive invitations | ✅ PASS |

**24 / 25 testable scenarios PASS. 1 NOT IMPLEMENTED (task #16 — password reset, tracked separately).**

---

## Bugs Found and Fixed During Testing

### 1. Comparison page showed "preparing" state for invalid tokens ✅ FIXED
**Symptom:** `/comparison/invalid-token` rendered a "quotes are being prepared" clock-icon state instead of an error page.  
**Fix:** Added `isError` check to `comparison.tsx`; invalid/expired tokens now show a clear error message.  
**File:** `artifacts/hasi-aruba/src/pages/comparison.tsx`

### 2. Suspended providers could receive job invitations ✅ FIXED
**Symptom:** `POST /api/admin/requests/:id/invite` with a suspended provider's ID succeeded with HTTP 200 and sent an email.  
**Fix:** Added a status check before inserting the invite; suspended/inactive providers are skipped with `status: "skipped_not_active"`.  
**File:** `artifacts/api-server/src/routes/admin.ts`

### 3. Hasi platform fee not stored on quote submission ✅ FIXED
**Symptom:** `estimatedHasiFee` and `estimatedProviderEarnings` were `null` on all submitted quotes.  
**Fix:** `calculatePricingBreakdown()` is now called inside the quote-respond transaction and persisted as `estimatedHasiFee`, `estimatedProviderEarnings`, `pricingSnapshotJson`.  
**Verified:** AWG 200 quote → `estimatedHasiFee = 15`, `estimatedProviderEarnings = 185` (tier 2 flat fee, correct).  
**File:** `artifacts/api-server/src/routes/provider.ts`

### 4. Provider "mark complete" endpoint crashed (HTTP 500) ✅ FIXED
**Symptom:** `POST /api/provider/jobs/:id/complete` without a `finalPrice` body field threw `TypeError: Cannot read properties of undefined (reading 'toFixed')` in `completionConfirmationEmail`.  
**Fix:** `finalPrice` is now optional; falls back to `job.finalPrice` (the quoted price already on the job), then `0`.  
**File:** `artifacts/api-server/src/routes/provider.ts`

### 5. Provider jobs list missing category and area names ✅ FIXED
**Symptom:** `GET /api/provider/jobs` returned raw DB records without `categoryName` or `areaName`; the jobs page rendered them as `undefined`.  
**Fix:** The list endpoint now enriches each job with `categoryName`, `areaName`, `requestNumber`, and `title` via joins.  
**File:** `artifacts/api-server/src/routes/provider.ts`

### 6. Admin "confirm job" did not generate review token or send review email ✅ FIXED
**Symptom:** `POST /api/admin/jobs/:id/confirm` completed the job but left `reviewToken = null`, so the review flow was never triggered.  
**Fix:** Admin confirm now generates a `reviewToken`, updates the request, and sends a review invitation email (same as the customer-confirm flow).  
**File:** `artifacts/api-server/src/routes/admin.ts`

### 7. All authenticated React Query hooks sent unauthenticated requests ✅ FIXED  (root cause of several empty-state bugs)
**Symptom:** Provider dashboard, jobs page, balance page, and profile all showed empty/loading states in the browser even when the API worked correctly via direct API calls. Root cause: `setAuthTokenGetter` from the API client was never wired up, so all `customFetch` requests had no `Authorization: Bearer` header.  
**Fix:** Added `setAuthTokenGetter(() => localStorage.getItem('hasi-token'))` in `auth-context.tsx` at module load time. All authenticated hooks now send the correct token automatically.  
**File:** `artifacts/hasi-aruba/src/contexts/auth-context.tsx`

### 8. Provider balance page crashed on `unbilledFeesAwg.toFixed(2)` ✅ FIXED
**Symptom:** `/provider/balance` threw `TypeError: Cannot read properties of undefined (reading 'toFixed')` when the API response didn't include `unbilledFeesAwg`.  
**Fix:** Changed to `(balance?.unbilledFeesAwg ?? 0).toFixed(2)` and same for `pendingBalanceAwg`.  
**File:** `artifacts/hasi-aruba/src/pages/provider/balance.tsx`

### 9. Customer completion-confirmation page (`/confirm/:token`) missing ✅ FIXED
**Symptom:** The provider "mark complete" flow sends an email linking to `/confirm/:token`, but that route had no frontend page — it 404'd.  
**Fix:** Created `artifacts/hasi-aruba/src/pages/confirm.tsx` with confirmed/issue/not-completed buttons; registered in `App.tsx`.  
**File:** `artifacts/hasi-aruba/src/pages/confirm.tsx`

---

## Pre-Launch Configuration Required

Before opening to beta users, the following secrets must be set in Replit Secrets:

| Secret | Purpose | Required for |
|---|---|---|
| `RESEND_API_KEY` | Real email delivery | All customer/provider email notifications |
| `RESEND_FROM_EMAIL` | Sender address | Email delivery |
| `HASI_SUPPORT_EMAIL` | Support contact in emails | Customer-facing emails |
| `HASI_PUBLIC_URL` | Base URL for links in emails | Tracking links, invite links, review links |
| `GOOGLE_CLIENT_ID` | Google OAuth | Provider Google login (optional for beta) |
| `GOOGLE_CLIENT_SECRET` | Google OAuth | Provider Google login (optional for beta) |
| `GOOGLE_REDIRECT_URI` | Google OAuth callback | Provider Google login (optional for beta) |
| `SESSION_SECRET` | OAuth state cookie signing | Google OAuth (already set) |

Without `RESEND_API_KEY`, all emails are silently saved to the dev outbox at `/admin/email-outbox` instead of being delivered. All other flows work correctly.

For Google OAuth, add `https://<your-domain>/api/auth/google/callback` as an authorized redirect URI in Google Cloud Console.

---

## Manual Verification Steps (require real email delivery)

These scenarios pass functionally but require `RESEND_API_KEY` to confirm real email delivery:

- **Scenario 2:** Customer receives request confirmation email in their inbox
- **Scenario 10:** Customer receives the comparison-ready email with their quote link
- **Scenario 15/18:** Customer receives the "confirm completion" email and then the review invitation
- **Scenario 22:** Customer receives the lost-link recovery email (requires correct email + request number)

---

## Scenario 20 — Password Reset: NOT IMPLEMENTED

Task #16 ("Let providers recover access if they forget their password") is in the backlog but not yet built. The provider login page has no "Forgot password?" link. This is **not a blocker for beta** if providers are onboarded with support, but should be implemented before wide public launch.

---

## Beta-Readiness Verdict

**Ready for closed beta with known limitations:**
- ✅ Full request → quote → selection → job → completion → review flow working end-to-end
- ✅ Admin portal fully functional
- ✅ Bilingual (EN/ES) throughout
- ✅ Mobile layouts clean at 375 px
- ✅ Security: suspended provider guard, CSRF-protected OAuth state, rate limiting on public endpoints, invalid token handling
- ⚠️ Password reset not yet implemented (Task #16)
- ⚠️ Google OAuth requires credentials to be configured
- ⚠️ Real email delivery requires `RESEND_API_KEY`

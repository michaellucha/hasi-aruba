---
name: Inspection workflow implementation
description: Full inspection flow implemented — schema, routes, API client, and frontend pages
---

## Rule
After accepting an inspection offer, the platform enters `inspection_scheduled` state. The flow from there is:
1. Provider marks inspection complete → `inspection_completed` (POST /api/provider/jobs/:id/mark-inspection-complete)
2. Provider submits final quote via invite link → autoPublish APPROVE_ONLY_STATUSES auto-approves it without changing request status
3. Customer sees final quote on comparison page → can accept (POST select) or decline (POST decline-inspection-provider)
4. Customer can also request-more-providers (POST request-more-providers) → status becomes `looking_for_more_providers`

## Key design decisions
- **APPROVE_ONLY_STATUSES** (in autoPublish.ts): `inspection_scheduled` and `looking_for_more_providers` — responses get approved and comparison token ensured, but request status is NOT upgraded. This prevents overwriting these special states.
- **Job conversion**: When a customer accepts a final quote from the *same* inspection provider, the existing inspection job is updated (status → selected, finalPrice, responseId) rather than creating a new job. Checked by matching `providerId` of the response against the inspection job.
- **inspectionProviderId** on `customer_requests` still uses `(request as any).inspectionProviderId` because it's added via migration only (not in drizzle schema source). `inspectionOutcome` and `inspectionCompletedAt` on `jobs` ARE in the drizzle schema and no longer need `as any`.

## New DB columns (on jobs table)
- `inspectionCompletedAt` (timestamptz, nullable) — set by mark-inspection-complete
- `inspectionOutcome` (text, nullable) — "final_quote_accepted" or "declined_by_customer"
Both added via `ALTER TABLE jobs ADD COLUMN IF NOT EXISTS` in seed-startup.ts runSchemaMigrations().

## New API endpoints
- POST /api/provider/jobs/:id/mark-inspection-complete
- POST /api/requests/comparison/:token/decline-inspection-provider
- POST /api/requests/comparison/:token/request-more-providers

**Why:**
The existing select endpoint would have created duplicate jobs and upgraded request status incorrectly. These new endpoints handle the special-case state transitions cleanly.

**How to apply:**
Any future inspection-related endpoints should respect APPROVE_ONLY_STATUSES in autoPublish.ts and check for the job-conversion pattern before creating new jobs.

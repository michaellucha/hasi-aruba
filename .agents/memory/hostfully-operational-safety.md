---
name: Hostfully operational safety
description: Durable safety and privacy rules for Hostfully-backed Lucha operational context
---

Treat a Hostfully reconciliation as one serialized generation: fetch and validate the complete upstream property/reservation set before atomically promoting it, and preserve the last successful generation on suspicious empty, malformed, or failed responses.

**Why:** Partial or out-of-order generations can incorrectly label an occupied property vacant, which affects provider access controls rather than only display.

**How to apply:** Serialize every scheduler, webhook, and manual sync before fetching; never clear cached reservations from an unexpectedly empty response; keep stale warnings tied to the last complete successful generation.

Freshness is per linked property, not only per integration. A property omitted from a later complete generation must become unavailable/unknown immediately even if the rest of the sync succeeds.

**Why:** Advancing one global sync timestamp can make an omitted property's old vacancy look fresh and bypass guest-present controls.

**How to apply:** Track whether each property was present in the promoted generation and fail closed for linked properties that were not.

Hostfully Premium Customer keys copied from Agency Settings use the live API with the account's Agency UID. Use `https://api.hostfully.com` with current `/api/v3.3/properties` and `/api/v3.3/leads` paths unless Hostfully issues sandbox-specific credentials.

**Why:** Sending a live key to the sandbox host can return an empty HTTP 200 response, while older Hostfully help examples show obsolete `/v3/...` production paths that return 404.

**How to apply:** Require the Agency UID before enabling sync, distinguish empty/invalid responses from network failures, and verify current paths against Hostfully's v3.3 reference.

Persist and return only allowlisted operational fields. Never retain full Hostfully lead/property/webhook payloads because they may contain guest identity, contact, payment, or booking-financial data.

**Why:** Hostfully is a source of operational timing, not a guest CRM or financial system inside Hasi.

**How to apply:** Normalize stable IDs, status, dates/times, block flags, counts, and property display data; discard all other upstream fields before database writes or API responses.

Guest-present authorization and provider conduct acknowledgment must be bound to the current stay context, and stale linked occupancy must fail closed.

**Why:** Reusing approval from an earlier stay or trusting stale vacancy can let work start around a different guest without current authorization.

**How to apply:** Version approvals from stable reservation identity/timing, use exact check-in/out instants when available, conservatively treat date-only boundaries as occupied, and block Start Work when linked context is stale.
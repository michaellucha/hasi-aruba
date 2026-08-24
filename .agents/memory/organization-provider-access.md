---
name: Organization provider access
description: Rules for the explicit Hasi Direct provider-to-organization access allowlist.
---

Organization-level provider access is explicit: an active, unpaused provider must have Hasi Direct approval and be enabled for an organization before they can use that organization in the provider workspace. The same enabled relationship controls the protected Lucha provider roster.

**Why:** Accepted assignments previously acted as implicit access, which made it impossible for admins to grant or revoke an organization relationship deliberately and prevented a provider from appearing before another assignment was created.

**How to apply:** Preserve the organization/provider allowlist as the authorization source when adding provider-facing organization features. Keep only customer-facing company and public display names in proof responses and roster UI. Existing accepted relationships are backfilled on startup so live relationships remain usable after rollout.
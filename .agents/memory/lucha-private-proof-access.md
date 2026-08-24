---
name: Lucha private proof access
description: Authorization policy for Lucha-linked Hasi Direct proof pages and mixed invoices.
---

Lucha-linked proof pages are private to verified `@luchaaruba.com` employees, using an organization-wide browser session rather than a per-property grant. Assigned providers may use their existing provider authentication only for assignments explicitly assigned to them.

**Why:** Lucha employees are the intended organizational audience for all Lucha proof documents, while providers must remain limited to their own work.

**How to apply:** Keep authorization before every proof metadata, media, and PDF response. Do not make Lucha proof tokens public. For invoices containing both Lucha and non-Lucha jobs, never create, advertise, or serve an invoice-wide proof report; retain the individually authorized job proof links instead.

For authorized proof views, identify service companies and individual providers only with the customer-facing company name and public display name. The separate “active Lucha providers” list is limited to distinct, approved, unpaused providers with live or review/remediation-stage Lucha work; completed, invoiced, cancelled, and historical-only assignments do not qualify.

**Why:** Owners need confidence that current work is performed by recognized providers, without exposing private legal/contact data or presenting historical providers as active.

**How to apply:** Keep this list behind the same proof authorization, minimize its payload to public identity fields, and keep Hasi’s coordination-only disclaimer visible beside the provider information.
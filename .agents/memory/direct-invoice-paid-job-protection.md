---
name: Direct invoice paid-job protection
description: Rules that prevent Hasi Direct invoice generation from billing a job twice.
---

Direct invoice generation must automatically exclude jobs already attached to a paid or corrected invoice. The job association remains on the paid invoice permanently.

**Why:** Administrators need to generate a new invoice safely without manually reconstructing payment history. Removing paid invoice job associations hides that history and enables accidental double billing.

**How to apply:** Only draft, finalizing, finalized, downloaded, and sent invoices may be replaced or consolidated. Paid/corrected invoice jobs remain immutable billing history; report the skipped paid-job count when a new draft is created.
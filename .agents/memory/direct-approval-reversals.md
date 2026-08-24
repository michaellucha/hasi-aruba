---
name: Direct approval reversals
description: Financial and visibility constraints when reopening a Hasi Direct completion approval.
---

An approved Hasi Direct completion may return to review only while it has no active, finalized, or paid invoice history and no billed Hasi fee. The safe destination is `provider_marked_complete` (Submitted for Review), not a generic pending status.

**Why:** Approval creates invoice eligibility, a Hasi fee entry, and proof visibility. Reversing a financially posted approval would leave invoices, provider balances, reviews, or proof links inconsistent.

**How to apply:** Use the dedicated admin reversal action rather than a generic status edit. Perform the financial cleanup and status change transactionally; preserve audit history, revoke obsolete proof access, and hide any approval-dependent review until the job is approved and reviewed again.
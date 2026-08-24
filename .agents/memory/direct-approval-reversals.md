---
name: Direct approval reversals
description: Financial and visibility constraints when reopening a Hasi Direct completion approval.
---

An approved Hasi Direct completion may return to review while every linked invoice is either a draft or cancelled and there is no billed Hasi fee. The safe destination is `provider_marked_complete` (Submitted for Review), not a generic pending status.

**Why:** Approval creates invoice eligibility, a Hasi fee entry, and proof visibility. Drafts are pre-financial workspaces and can be corrected, but reversing a finalizing, finalized, sent, corrected, or paid invoice would leave invoices, provider balances, reviews, or proof links inconsistent.

**How to apply:** Use the dedicated admin reversal action rather than a generic status edit. Remove the job from any linked draft and recalculate its remaining total, then perform the other cleanup and status change transactionally. Preserve audit history, revoke obsolete proof access, and hide any approval-dependent review until the job is approved and reviewed again.
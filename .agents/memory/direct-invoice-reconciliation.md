---
name: Direct invoice reconciliation
description: Financial and history-preservation rules that must stay consistent across every Direct invoice lifecycle path.
---

Direct invoice calculations must use one rule everywhere: the approved amount is split between labour and completion-breakdown materials (the breakdown cannot exceed the approved amount); receipts are evidenced additional costs and are added exactly once. Exact selected service-date bounds are retained for reconciliation, while paid/corrected invoice ownership is permanent in both the junction model and legacy eligible-job pointer model.

**Why:** Mixing calculation paths made draft previews, edits, finalized PDFs, and regenerated PDFs disagree. Releasing or overlooking terminal ownership could also rewrite financial history by re-billing a paid job.

**How to apply:** Use the shared reconciliation helper for draft creation, draft edits, receipt corrections, finalization, regeneration, and review diagnostics. Preserve period boundaries even when a legacy invoice only has a YYYY-MM label. Before assigning or finalizing work, reject terminal ownership in both data representations.
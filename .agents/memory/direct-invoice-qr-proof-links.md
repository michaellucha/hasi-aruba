---
name: Direct invoice QR proof links
description: The confirmed access model for work-level and invoice-level evidence links in Direct invoices.
---

Every work item on a Direct invoice has a QR code to its individual public proof page. The invoice footer has a separate QR code to a complete, invoice-wide proof page that collects every work item’s validated media.

**Why:** Individual recipients need a focused work record, while accounts teams need one scannable proof collection for the full invoice. Both views use capability tokens so no account is required.

**How to apply:** Keep the invoice-wide token independently revocable and never automatically reissue a revoked token during PDF regeneration. Generated financial snapshots must include receipt amounts consistently in both subtotal and total so the PDF and administrative invoice view agree.
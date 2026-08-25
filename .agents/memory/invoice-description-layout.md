---
name: Invoice description layout
description: Rules for keeping Hasi Direct invoice line items readable when a completion has a long narrative.
---

Invoice line items should show a compact work summary, not an unbounded completion narrative. When a description exceeds the table’s line budget, preserve the opening context and direct the reader to the individual work proof for the full detail.

**Why:** A long narrative in a narrow invoice column forces a very tall row, creates large apparent gaps, and can leave continuation pages with little useful invoice context. Full completion detail remains available through the line-item proof link and work report.

**How to apply:** Keep the category, a bounded wrapped description, financial amounts, and materials together in the invoice row. Use the same font for height measurement and rendering so page-break decisions match the visual output. Do not truncate the completion narrative in its proof document.

The summary routine must have both a strict input/line budget and a guaranteed-progress suffix trim. If its final line cannot be shortened further, drop that line and render only the proof suffix rather than retrying the same text.

**Why:** A no-progress word-removal loop can block PDF completion and leave invoice finalization waiting indefinitely.

**How to apply:** Stop scanning once the line budget is reached; whenever a trimming step produces the same string, stop trimming instead of looping.
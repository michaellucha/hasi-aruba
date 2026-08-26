---
name: PostgreSQL timestamp CASE typing
description: Avoid PostgreSQL treating bound Date values as text when they appear inside CASE expressions
---

When a `CASE` expression selects between bound JavaScript `Date` values and its result is compared with a timestamp column, cast each date branch explicitly to `timestamptz`.

**Why:** PostgreSQL can resolve unknown parameters inside `CASE` as text, producing `operator does not exist: timestamp with time zone < text` even though direct timestamp-to-parameter comparisons work.

**How to apply:** Use explicit timestamp casts for all bound date branches in raw SQL `CASE` expressions used by schedulers, cooldowns, and role-specific time windows.
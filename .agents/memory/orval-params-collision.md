---
name: Orval params collision pattern
description: Orval generates duplicate *Params export when endpoint has both path params AND query params
---

**Rule:** When an endpoint has BOTH a path parameter (e.g., `{id}`) AND query parameters (e.g., `page`), Orval generates `{OperationIdPascal}Params` in BOTH `generated/api.ts` (Zod schema for path params) AND `generated/types/` (TypeScript interface for query params). Both are re-exported by `index.ts`, causing TS2308 collision.

**Why:** The zod output generates path-param Zod schemas named `{Op}Params`, while the React Query output generates query-param TypeScript interfaces also named `{Op}Params`. lib/api-zod/src/index.ts re-exports both.

**Pattern that avoids collision:** Endpoints with ONLY path params OR ONLY query params don't collide — only the combination triggers it.

**Fix options:**
1. Remove the query param from the endpoint (quickest)
2. Rename the operationId (but new name still collides with same pattern)
3. Don't use the endpoint at all in that combined form

**Applied fix:** Removed `page` query param from `GET /providers/{id}/reviews`.

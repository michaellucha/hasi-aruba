---
name: DB build requirement
description: After adding schema files to lib/db/src/schema/, must rebuild dist/ before dependent packages can typecheck
---

**Rule:** The `@workspace/db` package has `emitDeclarationOnly: true` in its tsconfig (composite mode). After adding new schema files (e.g., `categories.ts`, `billing.ts`), the `dist/` directory only contains the OLD declarations until you rebuild.

**Why:** `pnpm --filter @workspace/api-server run typecheck` fails with "Module '@workspace/db' has no exported member 'X'" because the dist/ still has the old schema index.

**How to apply:** After any change to `lib/db/src/schema/`:
```bash
cd lib/db && npx tsc -p tsconfig.json
```
This regenerates `dist/schema/*.d.ts` files.

**Then:** Run `pnpm --filter @workspace/db run push` to push schema changes to the database.

**Order:** 1. Write schema files → 2. `tsc -p tsconfig.json` → 3. `pnpm db push` → 4. api-server typecheck

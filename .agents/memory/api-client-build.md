---
name: API client build requirement
description: After manually editing generated/api.ts, the lib/api-client-react package must be rebuilt to regenerate dist/ .d.ts files
---

## Rule
`artifacts/hasi-aruba` uses TypeScript project references. It resolves `@workspace/api-client-react` through compiled `.d.ts` files in `lib/api-client-react/dist/`, not through the TypeScript source directly.

After any manual edits to `lib/api-client-react/src/generated/api.ts`, run:
```
cd lib/api-client-react && npx tsc -p tsconfig.json
```

**Why:**
The hasi-aruba tsconfig.json has `"references": [{ "path": "../../lib/api-client-react" }]`. With project references, `tsc --noEmit` reads the referenced project's built output (.d.ts), not its source. New exports added to api.ts won't be visible to the type checker until the package is rebuilt.

**How to apply:**
Any time you manually append mutation hooks or query functions to `generated/api.ts` (e.g., for new API endpoints), rebuild the package before running `tsc --noEmit` on the frontend.

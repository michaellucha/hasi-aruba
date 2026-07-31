---
name: Orval codegen types directory conflict
description: Removing the `schemas` option from orval zod config to prevent duplicate-export TypeScript errors between generated/api.ts and generated/types/
---

## The Rule

Do NOT include `schemas: { path: "generated/types", type: "typescript" }` in the `zod` section of `lib/api-spec/orval.config.ts`.

## Why

Orval generates both:
- `generated/api.ts` — Zod schema values (e.g. `export const RequestUploadUrlBody = zod.object(...)`)
- `generated/types/<name>.ts` — TypeScript interfaces with the **same names**

When `lib/api-zod/src/index.ts` does `export * from "./generated/api"` and `export * from "./generated/types"`, TypeScript throws:

> TS2308: Module './generated/api' has already exported a member named 'RequestUploadUrlBody'. Consider explicitly re-exporting to resolve the ambiguity.

Even `export type * from "./generated/types"` does NOT resolve it — TypeScript still flags the conflict.

## How to Apply

Keep `lib/api-spec/orval.config.ts` zod output WITHOUT the `schemas` line:

```ts
output: {
  workspace: apiZodSrc,
  client: "zod",
  target: "generated",
  // NO: schemas: { path: "generated/types", type: "typescript" },
  mode: "split",
  clean: true,
  ...
}
```

And keep `lib/api-zod/src/index.ts` as simply:
```ts
export * from "./generated/api";
```

The Zod schemas already provide full TypeScript types via `z.infer<typeof Schema>` — the separate types/ directory is redundant.

If you encounter this error after a codegen run, this is the fix. Do not try to resolve it via explicit re-exports or `export type *` — remove the `schemas` option instead.

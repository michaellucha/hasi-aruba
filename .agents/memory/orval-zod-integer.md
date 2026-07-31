---
name: Orval + Zod integer fix
description: Orval generates z.int() for OpenAPI integer fields but this is Zod v4 API — Zod v3 has no z.int()
---

**Rule:** In the OpenAPI spec, use `type: number` instead of `type: integer` for all numeric fields. Orval maps `integer` → `z.int()` (Zod v4), but the workspace uses Zod v3 where `z.int()` does not exist.

**Why:** Running codegen with `type: integer` in the spec produces `zod.int()` calls in the generated files, which fail TypeScript compilation with `Property 'int' does not exist on type 'ZodType'`.

**How to apply:** Any time the OpenAPI spec is modified, grep for `type: integer` and replace with `type: number`. Manual integer validation can be added in route handlers if needed.

**Fix command:**
```bash
sed -i 's/type: integer/type: number/g' lib/api-spec/openapi.yaml
```

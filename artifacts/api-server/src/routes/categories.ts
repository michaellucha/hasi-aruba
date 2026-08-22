import { Router } from "express";
import { db, pool, serviceCategoriesTable, directCategoriesTable, serviceSubcategoriesTable } from "@workspace/db";
import { eq, asc } from "drizzle-orm";
import { requireAuth } from "../lib/auth";
import { generateId } from "../lib/tokens";
import { logAudit } from "../lib/audit";

const router = Router();

// GET /api/categories
router.get("/", async (_req, res) => {
  const cats = await db.select().from(serviceCategoriesTable)
    .where(eq(serviceCategoriesTable.isActive, true))
    .orderBy(asc(serviceCategoriesTable.sortOrder));
  res.json(cats.map(c => ({ id: c.id, name: c.name, nameEs: c.nameEs, slug: c.slug })));
});

// GET /api/categories/direct — active Hasi Direct provider categories
router.get("/direct", async (_req, res) => {
  const cats = await db.select().from(directCategoriesTable)
    .where(eq(directCategoriesTable.isActive, true))
    .orderBy(asc(directCategoriesTable.sortOrder));
  res.json(cats.map(c => ({ id: c.id, name: c.name, nameEs: c.nameEs, slug: c.slug })));
});

// GET /api/admin/categories
router.get("/admin", requireAuth("admin", "staff"), async (_req, res) => {
  const cats = await db.select().from(serviceCategoriesTable).orderBy(asc(serviceCategoriesTable.sortOrder));
  res.json(cats);
});

// POST /api/admin/categories
router.post("/admin", requireAuth("admin"), async (req, res) => {
  const { name, nameEs, slug, sortOrder } = req.body as { name: string; nameEs: string; slug: string; sortOrder?: number };
  if (!name || !nameEs || !slug) { res.status(400).json({ error: "name, nameEs, slug required" }); return; }
  const id = generateId();
  const [cat] = await db.insert(serviceCategoriesTable).values({ id, name, nameEs, slug, sortOrder: sortOrder ?? 0 }).returning();
  await logAudit({ actor: "admin", action: "create_category", entityType: "category", entityId: id, description: `Created category: ${name}` });
  res.status(201).json(cat);
});

// PATCH /api/admin/categories/:id
router.patch("/admin/:id", requireAuth("admin"), async (req, res) => {
  const id = req.params['id'] as string;
  const { name, nameEs, slug, isActive, sortOrder } = req.body as {
    name?: string; nameEs?: string; slug?: string; isActive?: boolean; sortOrder?: number;
  };
  // Build raw SQL partial update — Drizzle's .set() overloads reject conditional spreads
  const cols: string[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const vals: any[] = [];
  if (name !== undefined)      { vals.push(name);      cols.push(`name = $${vals.length}`); }
  if (nameEs !== undefined)    { vals.push(nameEs);    cols.push(`name_es = $${vals.length}`); }
  if (slug !== undefined)      { vals.push(slug);      cols.push(`slug = $${vals.length}`); }
  if (isActive !== undefined)  { vals.push(isActive);  cols.push(`is_active = $${vals.length}`); }
  if (sortOrder !== undefined) { vals.push(sortOrder); cols.push(`sort_order = $${vals.length}`); }
  if (cols.length === 0) { res.status(400).json({ error: "No fields to update" }); return; }
  vals.push(id);
  await pool.query(`UPDATE service_categories SET ${cols.join(', ')} WHERE id = $${vals.length}`, vals);
  const [updated] = await db.select().from(serviceCategoriesTable).where(eq(serviceCategoriesTable.id, id)).limit(1);
  if (!updated) { res.status(404).json({ error: "Category not found" }); return; }
  res.json(updated);
});

// GET /api/admin/categories/direct
router.get("/admin/direct", requireAuth("admin", "staff"), async (_req, res) => {
  const cats = await db.select().from(directCategoriesTable).orderBy(asc(directCategoriesTable.sortOrder));
  res.json(cats);
});

// POST /api/admin/categories/direct
router.post("/admin/direct", requireAuth("admin"), async (req, res) => {
  const { name, nameEs, slug, sortOrder } = req.body as { name?: string; nameEs?: string; slug?: string; sortOrder?: number };
  if (!name?.trim() || !nameEs?.trim() || !slug?.trim()) {
    res.status(400).json({ error: "name, nameEs, slug required" });
    return;
  }
  const id = generateId();
  const [cat] = await db.insert(directCategoriesTable).values({
    id,
    name: name.trim(),
    nameEs: nameEs.trim(),
    slug: slug.trim(),
    sortOrder: typeof sortOrder === "number" && Number.isFinite(sortOrder) ? sortOrder : 0,
  }).returning();
  await logAudit({ actor: "admin", action: "create_direct_category", entityType: "direct_category", entityId: id, description: `Created Direct category: ${name.trim()}` });
  res.status(201).json(cat);
});

// PATCH /api/admin/categories/direct/:id
router.patch("/admin/direct/:id", requireAuth("admin"), async (req, res) => {
  const id = req.params.id as string;
  const { name, nameEs, slug, isActive, sortOrder } = req.body as {
    name?: string; nameEs?: string; slug?: string; isActive?: boolean; sortOrder?: number;
  };
  const updates: Partial<typeof directCategoriesTable.$inferInsert> = {};
  if (name !== undefined) updates.name = String(name).trim();
  if (nameEs !== undefined) updates.nameEs = String(nameEs).trim();
  if (slug !== undefined) updates.slug = String(slug).trim();
  if (isActive !== undefined) updates.isActive = Boolean(isActive);
  if (sortOrder !== undefined) updates.sortOrder = Number(sortOrder);
  if (Object.keys(updates).length === 0) {
    res.status(400).json({ error: "No fields to update" });
    return;
  }
  const [updated] = await db.update(directCategoriesTable)
    .set(updates)
    .where(eq(directCategoriesTable.id, id))
    .returning();
  if (!updated) {
    res.status(404).json({ error: "Direct category not found" });
    return;
  }
  await logAudit({ actor: "admin", action: "update_direct_category", entityType: "direct_category", entityId: id, description: `Updated Direct category: ${updated.name}` });
  res.json(updated);
});

export default router;

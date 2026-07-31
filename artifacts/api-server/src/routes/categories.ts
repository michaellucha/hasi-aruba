import { Router } from "express";
import { db, serviceCategoriesTable, serviceSubcategoriesTable } from "@workspace/db";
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
  const { id } = req.params;
  const { name, nameEs, slug, isActive, sortOrder } = req.body as {
    name?: string; nameEs?: string; slug?: string; isActive?: boolean; sortOrder?: number;
  };
  // Build typed partial update, cast to avoid drizzle spread-union limitation
  const setValues: { name?: string; nameEs?: string; slug?: string; isActive?: boolean; sortOrder?: number } = {};
  if (name !== undefined) setValues.name = name;
  if (nameEs !== undefined) setValues.nameEs = nameEs;
  if (slug !== undefined) setValues.slug = slug;
  if (isActive !== undefined) setValues.isActive = isActive;
  if (sortOrder !== undefined) setValues.sortOrder = sortOrder;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await (db.update(serviceCategoriesTable) as any).set(setValues).where(eq(serviceCategoriesTable.id, id));
  const [updated] = await db.select().from(serviceCategoriesTable).where(eq(serviceCategoriesTable.id, id)).limit(1);
  if (!updated) { res.status(404).json({ error: "Category not found" }); return; }
  res.json(updated);
});

export default router;

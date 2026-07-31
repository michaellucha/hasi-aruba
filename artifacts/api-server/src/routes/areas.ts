import { Router } from "express";
import { db, arubaAreasTable } from "@workspace/db";
import { eq, asc } from "drizzle-orm";
import { requireAuth } from "../lib/auth";
import { generateId } from "../lib/tokens";

const router = Router();

// GET /api/areas
router.get("/", async (_req, res) => {
  const areas = await db.select().from(arubaAreasTable)
    .where(eq(arubaAreasTable.isActive, true))
    .orderBy(asc(arubaAreasTable.name));
  res.json(areas.map(a => ({ id: a.id, name: a.name, nameEs: a.nameEs })));
});

// GET /api/admin/areas
router.get("/admin", requireAuth("admin", "staff"), async (_req, res) => {
  const areas = await db.select().from(arubaAreasTable).orderBy(asc(arubaAreasTable.name));
  res.json(areas);
});

// POST /api/admin/areas
router.post("/admin", requireAuth("admin"), async (req, res) => {
  const { name, nameEs } = req.body as { name: string; nameEs: string };
  if (!name || !nameEs) { res.status(400).json({ error: "name, nameEs required" }); return; }
  const id = generateId();
  const [area] = await db.insert(arubaAreasTable).values({ id, name, nameEs }).returning();
  res.status(201).json(area);
});

export default router;

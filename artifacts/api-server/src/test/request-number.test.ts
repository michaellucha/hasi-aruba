/**
 * Request numbers: simultaneous submissions each get their own number (no 500s).
 * Before the fix, nextRequestNumber() read and then wrote the sequence, so parallel requests
 * could get the same HA- number and all but one failed on the unique constraint.
 */
import { describe, it, expect, afterAll } from "vitest";
import request from "supertest";
import { like } from "drizzle-orm";
import { db, pool, customerRequestsTable } from "@workspace/db";
import app from "../app.js";

const tag = Math.random().toString(36).slice(2, 8);

afterAll(async () => {
  await pool.query("UPDATE customer_requests SET status = 'cancelled' WHERE email LIKE $1", [`seq-${tag}-%@example.invalid`]);
  await pool.end();
});

describe("POST /api/requests — request numbers", () => {
  it("gives 8 simultaneous requests 8 different numbers", async () => {
    const results = await Promise.all(Array.from({ length: 8 }, (_, i) =>
      request(app).post("/api/requests").send({
        fullName: "Sequence Test", whatsapp: "+2975550900", email: `seq-${tag}-${i}@example.invalid`,
        categoryId: "cat-001", areaId: "area-001", title: `Parallel ${i}`, description: "Parallel submission test",
        agreeToTerms: true, timingType: "standard", inspectionAccepted: true,
      })));
    expect(results.map((r) => r.status)).toEqual(Array(8).fill(201));
    const numbers = results.map((r) => r.body.requestNumber as string);
    expect(new Set(numbers).size).toBe(8);
    const rows = await db.select({ n: customerRequestsTable.requestNumber }).from(customerRequestsTable)
      .where(like(customerRequestsTable.email, `seq-${tag}-%@example.invalid`));
    expect(rows).toHaveLength(8);
  });
});

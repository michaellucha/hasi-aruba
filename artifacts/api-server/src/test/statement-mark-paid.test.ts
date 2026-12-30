/**
 * Regression test: the admin Mark Paid button sends no request body. Express 5
 * leaves req.body undefined in that case, which used to crash the route with a
 * 500 before it could read the statement. A draft is used because it must be
 * refused with a 409 without writing anything.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.DATABASE_URL ??= "postgres://unused:unused@127.0.0.1:5/unused";
  process.env.JWT_SECRET ??= "test-secret";
});

import express from "express";
import request from "supertest";
import { db } from "@workspace/db";
import adminRouter from "../routes/admin.js";
import { signToken } from "../lib/auth.js";
import { ObjectStorageService } from "../lib/objectStorage.js";

function selectReturning(rows: unknown[]) {
  const chain: Record<string, unknown> = {};
  for (const method of ["from", "where", "limit", "orderBy"]) chain[method] = () => chain;
  chain.then = (resolve: (value: unknown[]) => unknown) => resolve(rows);
  return chain as never;
}

describe("PATCH /api/admin/statements/:id/paid", () => {
  afterEach(() => vi.restoreAllMocks());

  it("accepts a request with no body, as the Mark Paid button sends it", async () => {
    vi.spyOn(db, "select")
      .mockReturnValueOnce(selectReturning([{ id: "statement-1", status: "draft" }]))
      .mockReturnValueOnce(selectReturning([{ displayName: "Provider", email: null, accountId: null }]))
      .mockReturnValueOnce(selectReturning([]));

    const app = express();
    app.use(express.json());
    app.use("/api/admin", adminRouter);

    const res = await request(app)
      .patch("/api/admin/statements/statement-1/paid")
      .set("Authorization", `Bearer ${signToken({ sub: "admin-1", role: "admin", email: "admin@test.invalid" }, 300)}`);

    expect(res.status).toBe(409);
    expect(res.body.error).toBe("Only an issued statement can be marked paid");
  });

  it("marks a pending statement paid when the button sends no body", async () => {
    const statement = {
      id: "statement-2", statementNumber: "HS-TEST-0001", providerId: "provider-1",
      periodStart: "2026-11-01", periodEnd: "2026-11-30", totalDueAwg: 86.5, status: "pending_payment",
      paymentReference: null, paidDate: null, paidNote: null,
    };
    const item = {
      id: "item-1", statementId: "statement-2", source: "hasi_direct", jobNumber: "HD-TEST-1",
      propertyName: "Test property", serviceDate: "2026-11-05", description: "Test job",
      finalPrice: 865, labourAmount: 865, materialsAmount: 0, feeRate: 0.1, feeBasis: "labour", amountDue: 86.5,
    };
    vi.spyOn(db, "select")
      .mockReturnValueOnce(selectReturning([statement]))
      .mockReturnValueOnce(selectReturning([{ displayName: "Test Provider", email: null, accountId: null }]))
      .mockReturnValueOnce(selectReturning([item]));
    const saved = vi.spyOn(ObjectStorageService.prototype, "saveBufferAsPrivateObject")
      .mockImplementation(async (_buffer, subPath) => `/objects/${subPath}`);
    const writes: Record<string, unknown>[] = [];
    vi.spyOn(db, "update").mockImplementation((() => ({
      set: (values: Record<string, unknown>) => { writes.push(values); return { where: async () => undefined }; },
    })) as never);
    vi.spyOn(db, "insert").mockImplementation((() => ({ values: async () => undefined })) as never);

    const app = express();
    app.use(express.json());
    app.use("/api/admin", adminRouter);

    const res = await request(app)
      .patch("/api/admin/statements/statement-2/paid")
      .set("Authorization", `Bearer ${signToken({ sub: "admin-1", role: "admin", email: "admin@test.invalid" }, 300)}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "paid" });
    expect(saved).toHaveBeenCalledWith(expect.any(Buffer), "provider-fee-statements/statement-2.pdf", "application/pdf");
    const paid = writes.find((values) => values.status === "paid");
    expect(paid).toMatchObject({
      status: "paid",
      paidVerifiedBy: "admin@test.invalid",
      paidDate: new Date().toISOString().slice(0, 10),
      paymentReference: null,
      paidNote: null,
    });
    expect(paid?.paidAt).toBeInstanceOf(Date);
  });
});

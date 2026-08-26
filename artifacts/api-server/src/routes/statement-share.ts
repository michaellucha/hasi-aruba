import { Router } from "express";
import { and, eq, isNull } from "drizzle-orm";
import { db, monthlyStatementsTable, statementShareTokensTable } from "@workspace/db";
import { ObjectStorageService } from "../lib/objectStorage";
import { hashStatementShareToken } from "../lib/providerFeeSettlement";

const router = Router();

// This deliberately exposes only the PDF for the token's one settlement. The
// database stores a hash, so an accidental database read cannot be used as a
// public statement URL.
router.get("/share/:token", async (req, res) => {
  const token = req.params.token;
  if (!/^[a-f0-9]{64}$/i.test(token)) { res.status(404).end(); return; }
  const [row] = await db.select({ statement: monthlyStatementsTable })
    .from(statementShareTokensTable)
    .innerJoin(monthlyStatementsTable, eq(statementShareTokensTable.statementId, monthlyStatementsTable.id))
    .where(and(eq(statementShareTokensTable.tokenHash, hashStatementShareToken(token)), isNull(statementShareTokensTable.revokedAt)))
    .limit(1);
  const key = row?.statement.pdfStorageKey ?? row?.statement.pdfUrl;
  if (!key) { res.status(404).end(); return; }
  const url = await new ObjectStorageService().getSignedDownloadURL(key, 300);
  res.redirect(302, url);
});

export default router;
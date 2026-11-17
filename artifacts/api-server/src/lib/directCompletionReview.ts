/**
 * Hasi Direct completion review: approve a provider's reported work, or send it back for changes.
 *
 * Moved out of routes/admin-direct.ts (POST /assignments/:id/approve and /request-changes) without
 * changing what they do, so the hands-off approval for Lucha jobs (lib/orgHandsOffApproval.ts) runs the
 * exact admin path: the same locked re-read and checks (pending price change, the organization's price
 * confirmation, Lucha's charge flag), the same eligible invoice job, fee entry and founding counter, the
 * same access revocation, notifications and emails. Only the actor (and its audit role) differs.
 *
 * Each function returns the HTTP status and JSON body the admin route answers with.
 */
import {
  db, directAssignmentAuditTable, directAssignmentsTable, directClientOrganizationsTable, directEligibleJobsTable,
  directLabourPriceRequestsTable, platformSettingsTable, providerFeeEntriesTable, providerFeeRulesTable, providerProfilesTable,
} from "@workspace/db";
import { and, desc, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { calculateDirectBreakdown } from "./pricing";
import { calculateRuleFee } from "./providerFeeSettlement";
import { generateId } from "./tokens";
import { notify, notifyOrgAssignmentParticipants } from "./notify";
import { handsOffPriceToConfirm, needsOrgPriceConfirmation, orgPriceConfirmation } from "./directPriceConfirm";
import { publishJobEvent } from "./chatService";
import { revokeJobAccessGrants } from "./propertyAccess";
import { sendEmail, directChangesRequestedEmail, directCompletionApprovedEmail } from "./email";

export type ReviewOutcome = { status: number; body: Record<string, unknown> };

export interface ApproveInput {
  /** Who approves (admin email, or "system: Lucha verification by <name>"). */
  actor: string;
  /** Audit role: "admin" for the admin route, "system" for the hands-off approval. */
  actorRole: string;
  /** Optional admin labour override (labour only; materials are always added on top). */
  adjustedLabourAmount?: unknown;
  adjustmentReason?: string;
  /**
   * Hands-off approval only (lib/orgHandsOffApproval; the admin route never sets it): an agreed-price job
   * whose total is more than the agreed price (materials) also needs the organization's confirmation of that
   * exact total, checked here on the locked row (lib/directPriceConfirm handsOffPriceToConfirm).
   */
  handsOffPriceCheck?: boolean;
}

/** POST /api/admin/direct/assignments/:id/approve, as a function. 200 { ok, approvedAmount } or the admin route's error. */
export async function approveDirectCompletion(assignmentId: string, input: ApproveInput): Promise<ReviewOutcome> {
  // ── Pre-transaction: existence / status guard + stable ancillary data ─────────
  // The assignment is re-read INSIDE the transaction for all financial calculations
  // so that a concurrent price-change approval cannot produce stale economics.
  // This pre-tx fetch is only used for the early 404/status guard and for
  // notification/email data (provider email, org name) after the transaction.
  const [row] = await db
    .select({ assignment: directAssignmentsTable, org: directClientOrganizationsTable, provider: providerProfilesTable })
    .from(directAssignmentsTable)
    .leftJoin(directClientOrganizationsTable, eq(directAssignmentsTable.clientOrgId, directClientOrganizationsTable.id))
    .leftJoin(providerProfilesTable, eq(directAssignmentsTable.assignedProviderId, providerProfilesTable.id))
    .where(eq(directAssignmentsTable.id, assignmentId))
    .limit(1);

  if (!row) return { status: 404, body: { error: "Not found" } };
  if (row.assignment.status !== "provider_marked_complete") {
    return { status: 409, body: { error: "Assignment is not awaiting completion review" } };
  }

  // Validate the optional admin labour override before entering the tx.
  // adjustedLabourAmount overrides the labour portion only; materials are always added on top.
  const { adjustedLabourAmount, adjustmentReason } = input;
  let parsedAdjustedLabour: number | null = null;
  if (adjustedLabourAmount !== undefined && adjustedLabourAmount !== null && String(adjustedLabourAmount).trim() !== "") {
    parsedAdjustedLabour = Number(adjustedLabourAmount);
    if (!Number.isFinite(parsedAdjustedLabour) || parsedAdjustedLabour <= 0) {
      return { status: 400, body: { error: "Adjusted labour amount must be a positive finite number" } };
    }
    if (!adjustmentReason?.trim()) {
      return { status: 400, body: { error: "A reason is required when adjusting the amount" } };
    }
  }

  // Fetch platform settings + provider founding status outside the tx.
  // These are stable over the window of a single completion approval and do not
  // need to be part of the financial-correctness guarantee from the in-tx re-read.
  const [settingsRows, provFoundingRows] = await Promise.all([
    db.select().from(platformSettingsTable).where(eq(platformSettingsTable.id, "singleton")).limit(1),
    row.assignment.assignedProviderId
      ? db.select({ isFoundingProvider: providerProfilesTable.isFoundingProvider, foundingJobsUsed: providerProfilesTable.foundingJobsUsed })
          .from(providerProfilesTable).where(eq(providerProfilesTable.id, row.assignment.assignedProviderId)).limit(1)
      : Promise.resolve([] as { isFoundingProvider: boolean | null; foundingJobsUsed: number | null }[]),
  ]);
  const s0 = settingsRows[0];
  const foundingCtx = {
    isFoundingProvider: provFoundingRows[0]?.isFoundingProvider ?? false,
    foundingJobsUsed: provFoundingRows[0]?.foundingJobsUsed ?? 0,
    foundingJobsAllowed: s0?.foundingProviderFreeJobs ?? 2,
    foundingProviderEnabled: s0?.foundingProviderEnabled !== false,
  };

  const now = new Date();
  const billingPeriod = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const actor = input.actor;

  // ── Atomic write: approve + audit + fee records + founding-counter ────────────
  // Sentinel error classes distinguish workflow conflicts from genuine DB errors
  // so we can return 409 without masking genuine failures.
  class ApprovalConflictError extends Error {}
  class PendingPcrConflictError extends Error {}
  class OverrideBlockedError extends Error {}
  class NoPriceDataError extends Error {}
  class OrgPriceUnconfirmedError extends Error {}
  class OrgPriceOverrideError extends Error {}
  class ChargeFlaggedError extends Error {}

  // Declared in outer scope; assigned inside the tx callback for post-tx use.
  let finalApprovedAmount: number | null = null;

  try {
    await db.transaction(async (tx) => {
      // ── Step 0: Lock + re-read assignment (FOR UPDATE) ────────────────────────
      // SELECT ... FOR UPDATE acquires an exclusive row lock that serializes this
      // transaction against concurrent PCR approvals that also lock the same row.
      // One of the two concurrent transactions blocks here until the other commits,
      // guaranteeing that approvedLabourPrice (and all derived amounts) are computed
      // from the actual committed state — never a stale pre-lock snapshot.
      const [current] = await tx
        .select()
        .from(directAssignmentsTable)
        .where(eq(directAssignmentsTable.id, assignmentId))
        .for("update")
        .limit(1);

      if (!current || current.status !== "provider_marked_complete") {
        throw new ApprovalConflictError();
      }

      // ── Step 1a: Block labour override when an approved price change sets the contract ─
      // Once approvedLabourPrice is set, the provider and admin agreed on that amount.
      // An adjustedLabourAmount override would circumvent that agreement, so it is rejected.
      if (parsedAdjustedLabour !== null && current.approvedLabourPrice != null) {
        throw new OverrideBlockedError();
      }

      // ── Step 1b: Block while a price change request is still pending ───────────
      // Checked after re-reading the assignment so the pending-PCR check and all
      // financial computations share the same consistent READ COMMITTED snapshot.
      const [pendingPcr] = await tx
        .select({ id: directLabourPriceRequestsTable.id })
        .from(directLabourPriceRequestsTable)
        .where(and(
          eq(directLabourPriceRequestsTable.assignmentId, assignmentId),
          eq(directLabourPriceRequestsTable.status, "pending"),
        ))
        .limit(1);
      if (pendingPcr) throw new PendingPcrConflictError();

      // ── Step 1c: Price after the work — the organization's manager confirms it first ─
      // (lib/directPriceConfirm.ts). Hasi does not replace a price the organization confirms:
      // a wrong price goes back to the provider (request changes), then gets confirmed again.
      if (needsOrgPriceConfirmation(current)) {
        if (parsedAdjustedLabour !== null) throw new OrgPriceOverrideError();
        if (!(await orgPriceConfirmation(current, tx))) throw new OrgPriceUnconfirmedError();
      } else if (input.handsOffPriceCheck && (await handsOffPriceToConfirm(current)) && !(await orgPriceConfirmation(current, tx))) {
        throw new OrgPriceUnconfirmedError();
      }

      // ── Step 1d: The organization questioned this charge (Lucha charge flag) ────
      // While the flag is set Hasi does not approve the work (contract charge-flag). It is
      // cleared by the organization or by an admin on the job page (lib/orgChargeFlag.ts).
      if (current.chargeFlaggedAt) throw new ChargeFlaggedError();

      // ── Step 2: Compute financial values from the freshly-read assignment ──────
      // Materials from the provider's completion breakdown — always added on top of labour.
      const materialBreakdown: Array<{ label: string; amount: number }> = (() => {
        try { return JSON.parse(current.completionBreakdownJson ?? "[]"); } catch { return []; }
      })();
      const materialsTotal = materialBreakdown.reduce((s, item) => s + (Number(item.amount) || 0), 0);

      // labourForFee: the Direct fee base — always labour only, never includes materials.
      let labourForFee: number | null;
      if (parsedAdjustedLabour !== null) {
        // Admin override — materials still added on top.
        labourForFee = parsedAdjustedLabour;
        finalApprovedAmount = parsedAdjustedLabour + materialsTotal;
      } else {
        // Use the approved or original contract labour amount by default. A
        // completion submission does not silently replace the agreed price;
        // admins can make a documented override through adjustedLabourAmount.
        // Final fallback supports older records created without a labour price.
        const baseLabour = current.approvedLabourPrice ?? current.labourPrice ?? current.completionFinalAmount;
        labourForFee = baseLabour ?? null;
        finalApprovedAmount = baseLabour != null || materialsTotal > 0
          ? (baseLabour ?? 0) + materialsTotal
          : null;
      }

      // Guard: if every price source is null/zero AND there are no materials, the
      // eligible-job record cannot be created and the approval is ambiguous. Surface
      // a clear error rather than silently approving with no invoiceable record.
      if (!labourForFee && materialsTotal === 0 && current.assignedProviderId) {
        throw new NoPriceDataError();
      }

      const feeBreakdown: ReturnType<typeof calculateDirectBreakdown> | null =
        labourForFee && current.assignedProviderId
          ? calculateDirectBreakdown(labourForFee, foundingCtx)
          : null;
      const today = now.toISOString().slice(0, 10);
      const [configuredFeeRule] = current.assignedProviderId && current.clientOrgId && current.categoryId
        ? await tx.select().from(providerFeeRulesTable).where(and(
            eq(providerFeeRulesTable.providerId, current.assignedProviderId),
            eq(providerFeeRulesTable.clientOrgId, current.clientOrgId),
            eq(providerFeeRulesTable.categoryId, current.categoryId),
            eq(providerFeeRulesTable.isActive, true),
            or(isNull(providerFeeRulesTable.effectiveFrom), lte(providerFeeRulesTable.effectiveFrom, today)),
            or(isNull(providerFeeRulesTable.effectiveTo), gte(providerFeeRulesTable.effectiveTo, today)),
          )).orderBy(desc(providerFeeRulesTable.createdAt)).limit(1)
        : [];
      const configuredFee = configuredFeeRule && labourForFee != null
        ? calculateRuleFee(labourForFee, Number(configuredFeeRule.percentage))
        : null;

      // ── Step 3: Approve (secondary conditional WHERE guards against races) ─────
      const approveUpdated = await tx.update(directAssignmentsTable)
        .set({
          status: "admin_approved",
          adminApprovedAmount: finalApprovedAmount,
          adminApprovedAmountReason: adjustmentReason ?? null,
          adminApprovedAt: now,
          adminApprovedBy: actor,
        })
        .where(and(
          eq(directAssignmentsTable.id, assignmentId),
          eq(directAssignmentsTable.status, "provider_marked_complete"),
        ))
        .returning({ id: directAssignmentsTable.id });

      if (approveUpdated.length === 0) throw new ApprovalConflictError();

      // ── Step 4: Audit record ───────────────────────────────────────────────────
      await tx.insert(directAssignmentAuditTable).values({
        id: generateId(), assignmentId, actor, actorRole: input.actorRole,
        action: "approve_completion",
        description: parsedAdjustedLabour !== null
          ? `Completion approved with adjusted labour ${parsedAdjustedLabour} + materials ${materialsTotal} = ${finalApprovedAmount} (reason: ${adjustmentReason})`
          : `Completion approved. Amount: ${finalApprovedAmount}`,
      });

      // ── Step 5: Eligible invoice item ─────────────────────────────────────────
      // Created unconditionally whenever there is a positive approved total and an
      // assigned provider — covers labour-only, materials-only, and mixed completions.
      if (finalApprovedAmount && finalApprovedAmount > 0 && current.assignedProviderId && current.clientOrgId) {
        await tx.insert(directEligibleJobsTable).values({
          id: generateId(),
          assignmentId,
          providerId: current.assignedProviderId,
          clientOrgId: current.clientOrgId,
          approvedAmount: finalApprovedAmount,
          billingPeriod,
          eligibleAt: now,
        }).onConflictDoNothing();
      }

      // ── Step 6: Fee entry + founding-jobs counter (labour-based only) ──────────
      // Fee is calculated on the labour portion only. Materials-only completions
      // (labourForFee null) produce no fee entry but do produce an eligible-job record above.
      if ((configuredFee != null || feeBreakdown) && finalApprovedAmount && current.assignedProviderId) {
        await tx.insert(providerFeeEntriesTable).values({
          id: generateId(),
          providerId: current.assignedProviderId,
          directAssignmentId: assignmentId,
          entryType: "hasi_fee",
          amountAwg: configuredFee ?? feeBreakdown!.amountDueToHasi,
          description: `${configuredFeeRule?.name === "Plumbing Fee" ? "Plumbing Fee" : "Hasi Direct fee"} — ${current.assignmentNumber} (${row.org?.name ?? "direct"}) ${billingPeriod}`,
          isBilled: false,
          source: "hasi_direct",
          clientOrgId: current.clientOrgId,
          categoryId: current.categoryId,
          propertyName: current.propertyName,
          jobNumber: current.assignmentNumber,
          labourAmount: labourForFee,
          materialsAmount: materialsTotal,
          feeRate: configuredFeeRule?.percentage ?? null,
          feeBasis: configuredFeeRule?.feeBasis ?? "labor_only",
          feeRuleId: configuredFeeRule?.id ?? null,
        });

        // Increment founding-jobs counter if a founding discount was applied.
        if (!configuredFeeRule && feeBreakdown!.foundingDiscount > 0) {
          await tx.update(providerProfilesTable)
            .set({ foundingJobsUsed: sql`${providerProfilesTable.foundingJobsUsed} + 1` })
            .where(eq(providerProfilesTable.id, current.assignedProviderId));
        }
      }
    });
  } catch (e) {
    if (e instanceof OverrideBlockedError) {
      return { status: 400, body: { error: "This assignment has an approved labour price change. The agreed amount is used automatically — a manual labour override is not allowed." } };
    }
    if (e instanceof PendingPcrConflictError) {
      return { status: 409, body: { error: "There is a pending labour price change request. Resolve it (approve, decline, or request clarification) before approving completion." } };
    }
    if (e instanceof ApprovalConflictError) {
      return { status: 409, body: { error: "Assignment is no longer awaiting completion review" } };
    }
    if (e instanceof OrgPriceUnconfirmedError) {
      return { status: 409, body: { code: "org_price_unconfirmed", error: "This job had no agreed price. The organization's manager has to confirm the provider's price before you approve it. They were notified when the work was sent." } };
    }
    if (e instanceof ChargeFlaggedError) {
      return { status: 409, body: { code: "charge_flagged", error: "The organization questioned this charge. You can approve after the flag is cleared: by the organization, or with Clear flag on this page once the question is settled. Request changes from the provider if the price must change." } };
    }
    if (e instanceof OrgPriceOverrideError) {
      return { status: 409, body: { code: "org_price_override", error: "This job had no agreed price, so the organization confirms the provider's price. To change it, request changes from the provider; the organization then confirms the new price." } };
    }
    if (e instanceof NoPriceDataError) {
      return { status: 422, body: { error: "Cannot approve: no labour price is set on this assignment. Set a labour price before approving the completion." } };
    }
    throw e;
  }

  // The work is accepted: the provider no longer needs the property's codes.
  await revokeJobAccessGrants(assignmentId, "completion approved");

  // ── Notify provider (best-effort, outside transaction) ───────────────────────
  publishJobEvent({
    directAssignmentId: assignmentId,
    side: "provider",
    eventKey: `direct_approved:${assignmentId}`,
    body: `Completion for ${row.assignment.assignmentNumber} has been approved. Thank you for your work!`,
    notificationLevel: "normal",
  }).catch(() => {});
  if (row.assignment.assignedProviderId) {
    notify({
      recipientType: "provider",
      recipientId: row.assignment.assignedProviderId,
      eventKey: `direct:${assignmentId}:approved:${now.getTime()}`,
      title: "Completion Approved",
      body: `${row.assignment.assignmentNumber} — completion approved`,
      linkPath: `/provider/direct/${assignmentId}`,
    }).catch(() => {});

    if (row.provider?.email) {
      const html = directCompletionApprovedEmail(
        "en", row.assignment.assignmentNumber, row.assignment.propertyName,
        finalApprovedAmount ?? 0,
        row.org?.defaultCurrency ?? "AWG",
        `${process.env.PUBLIC_APP_URL ?? "https://hasiaruba.com"}/provider/direct/${assignmentId}`,
      );
      sendEmail({ to: row.provider.email, subject: `Completion approved — ${row.assignment.assignmentNumber}`, html }).catch(() => {});
    }
  }
  notifyOrgAssignmentParticipants(assignmentId, {
    eventKey: `direct:${assignmentId}:approved:${now.getTime()}`,
    title: "Completion approved",
    body: `${row.assignment.assignmentNumber} has been approved`,
    type: "quote",
  }).catch(() => {});

  return { status: 200, body: { ok: true, approvedAmount: finalApprovedAmount } };
}

/** POST /api/admin/direct/assignments/:id/request-changes, as a function. 200 { ok } or the admin route's error. */
export async function requestDirectCompletionChanges(
  assignmentId: string, notes: string | undefined, by: { actor: string; actorRole: string },
): Promise<ReviewOutcome> {
  const [row] = await db
    .select({ assignment: directAssignmentsTable, provider: providerProfilesTable })
    .from(directAssignmentsTable)
    .leftJoin(providerProfilesTable, eq(directAssignmentsTable.assignedProviderId, providerProfilesTable.id))
    .where(eq(directAssignmentsTable.id, assignmentId))
    .limit(1);

  if (!row) return { status: 404, body: { error: "Not found" } };
  const REQUESTABLE_STATUSES = ["provider_marked_complete", "completion_rejected"];
  if (!REQUESTABLE_STATUSES.includes(row.assignment.status)) {
    return { status: 409, body: { error: "Assignment is not awaiting completion review" } };
  }

  if (!notes?.trim()) return { status: 400, body: { error: "Notes are required when requesting changes" } };

  const now = new Date();
  const changesUpdated = await db.update(directAssignmentsTable)
    .set({ status: "changes_requested", changesRequestedNotes: notes.trim(), changesRequestedAt: now })
    .where(and(
      eq(directAssignmentsTable.id, assignmentId),
      inArray(directAssignmentsTable.status, REQUESTABLE_STATUSES),
    ))
    .returning({ id: directAssignmentsTable.id });

  if (changesUpdated.length === 0) {
    return { status: 409, body: { error: "Assignment is no longer in a state that allows requesting changes" } };
  }

  await db.insert(directAssignmentAuditTable).values({
    id: generateId(), assignmentId, actor: by.actor, actorRole: by.actorRole,
    action: "request_changes",
    description: `Changes requested: "${notes.trim().slice(0, 120)}${notes.trim().length > 120 ? "…" : ""}"`,
  });

  publishJobEvent({
    directAssignmentId: assignmentId,
    side: "provider",
    eventKey: `direct_changes_requested:${assignmentId}:${now.getTime()}`,
    body: `The HASI team has requested changes to the completion submission for ${row.assignment.assignmentNumber}. Please review and resubmit.`,
    notificationLevel: "normal",
  }).catch(() => {});
  if (row.assignment.assignedProviderId) {
    notify({
      recipientType: "provider",
      recipientId: row.assignment.assignedProviderId,
      eventKey: `direct:${assignmentId}:changes_requested:${now.getTime()}`,
      title: "Changes Requested",
      body: `${row.assignment.assignmentNumber}: the Hasi team has requested changes to your completion submission`,
      linkPath: `/provider/direct/${assignmentId}`,
    }).catch(() => {});

    if (row.provider?.email) {
      const html = directChangesRequestedEmail(
        "en", row.assignment.assignmentNumber, row.assignment.propertyName,
        notes.trim(),
        `${process.env.PUBLIC_APP_URL ?? "https://hasiaruba.com"}/provider/direct/${assignmentId}`,
      );
      sendEmail({ to: row.provider.email, subject: `Changes requested — ${row.assignment.assignmentNumber}`, html }).catch(() => {});
    }
  }
  notifyOrgAssignmentParticipants(assignmentId, {
    eventKey: `direct:${assignmentId}:changes_requested:${now.getTime()}`,
    title: "Completion changes requested",
    body: `${row.assignment.assignmentNumber} requires completion updates`,
    type: "quote",
  }).catch(() => {});

  return { status: 200, body: { ok: true } };
}

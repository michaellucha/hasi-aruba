/**
 * Hasi Direct — Provider routes
 * Mounted at /api/provider/direct (inside the provider router which already guards session auth)
 * Additional guard: requires hasDirectApproved = true on the provider profile.
 */
import { Router } from "express";
import { db, directAssignmentsTable, directAssignmentInvitesTable, directAssignmentAuditTable, directClientOrganizationsTable, providerProfilesTable, directEligibleJobsTable } from "@workspace/db";
import { eq, desc, and, isNull, inArray } from "drizzle-orm";
import { requireAuth, type AuthenticatedRequest } from "../lib/auth";
import { generateId } from "../lib/tokens";
import { notify, notifyAdmin } from "../lib/notify";
import { sendEmail, directChangesRequestedEmail, directCompletionApprovedEmail, directCompletionRejectedEmail } from "../lib/email";

const router = Router();

// All routes require provider session auth, then additionally Hasi Direct approval
router.use(requireAuth("provider"));

// ─── Hasi Direct guard ────────────────────────────────────────────────────────
router.use(async (req, res, next) => {
  const pid = (req as unknown as AuthenticatedRequest).auth?.providerId;
  if (!pid) { res.status(401).json({ error: "Unauthorized" }); return; }
  const [profile] = await db.select({ hasDirectApproved: providerProfilesTable.hasDirectApproved })
    .from(providerProfilesTable)
    .where(eq(providerProfilesTable.id, pid))
    .limit(1);
  if (!profile?.hasDirectApproved) {
    res.status(403).json({ error: "Hasi Direct access not granted" }); return;
  }
  next();
});

function providerId(req: AuthenticatedRequest): string {
  return req.auth.providerId ?? "";
}

// ─── Vagueness check for completion descriptions ──────────────────────────────
const VAGUE_PHRASES = [
  "work completed", "job done", "all done", "work done", "task completed",
  "task done", "finished", "complete", "done", "job complete",
];
function isVagueDescription(text: string): boolean {
  const normalized = (text ?? "").trim().toLowerCase();
  const wordCount = normalized.split(/\s+/).filter(Boolean).length;
  if (wordCount <= 5) return true;
  return VAGUE_PHRASES.some(p => normalized === p || normalized.startsWith(p + ".") || normalized.startsWith(p + ",") || normalized.includes(`. ${p}`) || normalized.includes(`, ${p}`));
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Fetch invite + assignment for the calling provider; 404 if not found. */
async function getInviteAndAssignment(assignmentId: string, pid: string) {
  const [row] = await db
    .select({
      invite: directAssignmentInvitesTable,
      assignment: directAssignmentsTable,
      org: directClientOrganizationsTable,
    })
    .from(directAssignmentInvitesTable)
    .innerJoin(directAssignmentsTable, eq(directAssignmentInvitesTable.assignmentId, directAssignmentsTable.id))
    .leftJoin(directClientOrganizationsTable, eq(directAssignmentsTable.clientOrgId, directClientOrganizationsTable.id))
    .where(and(
      eq(directAssignmentInvitesTable.providerId, pid),
      eq(directAssignmentsTable.id, assignmentId),
    ))
    .limit(1);
  return row ?? null;
}

// ─── List assignments ─────────────────────────────────────────────────────────

router.get("/assignments", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);
  const { status } = req.query as { status?: string };

  const rows = await db
    .select({
      invite: directAssignmentInvitesTable,
      assignment: directAssignmentsTable,
      org: { id: directClientOrganizationsTable.id, name: directClientOrganizationsTable.name },
    })
    .from(directAssignmentInvitesTable)
    .innerJoin(directAssignmentsTable, eq(directAssignmentInvitesTable.assignmentId, directAssignmentsTable.id))
    .leftJoin(directClientOrganizationsTable, eq(directAssignmentsTable.clientOrgId, directClientOrganizationsTable.id))
    .where(and(
      eq(directAssignmentInvitesTable.providerId, pid),
      ...(status ? [eq(directAssignmentInvitesTable.status, status)] : []),
    ))
    .orderBy(desc(directAssignmentsTable.createdAt));

  // Providers who have been locked out or declined must not see any private job details
  const TERMINAL_NON_WINNING = ["locked_out", "declined"];
  const ACTIVE_INVITE_STATUSES = ["accepted","in_progress","provider_marked_complete","changes_requested","admin_approved","ready_for_invoice","invoiced"];

  const result = rows.map(r => {
    const minimal = TERMINAL_NON_WINNING.includes(r.invite.status);
    if (minimal) {
      // Return only outcome metadata — no property, title, budget, org, schedule, or media
      return {
        inviteId: r.invite.id,
        inviteStatus: r.invite.status,
        invitedAt: r.invite.invitedAt,
        respondedAt: r.invite.respondedAt,
        id: r.assignment.id,
        assignmentNumber: r.assignment.assignmentNumber,
        assignmentType: r.assignment.assignmentType,
      };
    }
    return {
      inviteId: r.invite.id,
      inviteStatus: r.invite.status,
      invitedAt: r.invite.invitedAt,
      respondedAt: r.invite.respondedAt,
      id: r.assignment.id,
      assignmentNumber: r.assignment.assignmentNumber,
      assignmentType: r.assignment.assignmentType,
      status: r.assignment.status,
      propertyName: r.assignment.propertyName,
      title: r.assignment.title,
      description: r.assignment.description,
      priority: r.assignment.priority,
      estimatedBudget: r.assignment.estimatedBudget,
      requestedCompletionDate: r.assignment.requestedCompletionDate,
      appointmentDatetime: r.assignment.appointmentDatetime,
      accessInstructions: ACTIVE_INVITE_STATUSES.includes(r.invite.status)
        ? r.assignment.accessInstructions
        : null,
      mediaJson: r.assignment.mediaJson,
      clientOrg: { id: r.org?.id, name: r.org?.name },
      createdAt: r.assignment.createdAt,
    };
  });

  res.json(result);
});

// ─── Get assignment detail ────────────────────────────────────────────────────

router.get("/assignments/:id", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);
  const row = await getInviteAndAssignment(req.params.id, pid);
  if (!row) { res.status(404).json({ error: "Assignment not found or not accessible" }); return; }

  const a = row.assignment;
  const TERMINAL_NON_WINNING_DETAIL = ["locked_out", "declined"];

  // Locked-out or declined providers must not see any private job data
  if (TERMINAL_NON_WINNING_DETAIL.includes(row.invite.status)) {
    res.json({
      inviteId: row.invite.id,
      inviteStatus: row.invite.status,
      invitedAt: row.invite.invitedAt,
      respondedAt: row.invite.respondedAt,
      id: a.id,
      assignmentNumber: a.assignmentNumber,
      assignmentType: a.assignmentType,
    });
    return;
  }

  // Providers who were locked out or declined can see basic info but NOT any workflow data
  // produced by the winning (assigned) provider or admin review decisions.
  const isAssigned = a.assignedProviderId === pid;
  const ACTIVE_INVITE_STATUSES = ["accepted","in_progress","provider_marked_complete","changes_requested","admin_approved","ready_for_invoice","invoiced"];
  const showAccess = isAssigned && ACTIVE_INVITE_STATUSES.includes(row.invite.status);
  // Only the assigned provider sees completion/progress/review data
  const showWorkflowData = isAssigned;

  let progressNotes: Array<{ id: string; text: string; imagesJson: string[]; createdAt: string }> = [];
  if (showWorkflowData) {
    try { progressNotes = JSON.parse(a.progressNotesJson ?? "[]"); } catch { progressNotes = []; }
  }

  res.json({
    inviteId: row.invite.id,
    inviteStatus: row.invite.status,
    invitedAt: row.invite.invitedAt,
    respondedAt: row.invite.respondedAt,
    id: a.id,
    assignmentNumber: a.assignmentNumber,
    assignmentType: a.assignmentType,
    status: a.status,
    propertyName: a.propertyName,
    title: a.title,
    description: a.description,
    categoryId: a.categoryId,
    areaId: a.areaId,
    priority: a.priority,
    estimatedBudget: a.estimatedBudget,
    requestedCompletionDate: a.requestedCompletionDate,
    appointmentDatetime: a.appointmentDatetime,
    accessInstructions: showAccess ? a.accessInstructions : null,
    mediaJson: a.mediaJson,
    clientOrg: { id: row.org?.id, name: row.org?.name },
    // Completion/progress/review data — only visible to the assigned provider
    progressNotes: showWorkflowData ? progressNotes : [],
    completionFinalAmount: showWorkflowData ? a.completionFinalAmount : null,
    completionDate: showWorkflowData ? a.completionDate : null,
    completionDescription: showWorkflowData ? a.completionDescription : null,
    completionImagesJson: showWorkflowData ? a.completionImagesJson : null,
    completionBreakdownJson: showWorkflowData ? a.completionBreakdownJson : null,
    completionSubmittedAt: showWorkflowData ? a.completionSubmittedAt : null,
    changesRequestedNotes: showWorkflowData ? a.changesRequestedNotes : null,
    changesRequestedAt: showWorkflowData ? a.changesRequestedAt : null,
    adminApprovedAmount: showWorkflowData ? a.adminApprovedAmount : null,
    adminApprovedAt: showWorkflowData ? a.adminApprovedAt : null,
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
  });
});

// ─── Accept assignment ────────────────────────────────────────────────────────

router.post("/assignments/:id/accept", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);
  const row = await getInviteAndAssignment(req.params.id, pid);
  if (!row) { res.status(404).json({ error: "Not found" }); return; }
  if (row.invite.status !== "invited") {
    res.status(409).json({ error: "Invite is no longer in invited state" }); return;
  }

  const now = new Date();
  const assignmentId = req.params.id;

  try {
    await db.transaction(async (tx) => {
      if (row.assignment.assignmentType === "private_opportunity") {
        // Step 1: Atomic claim — conditionally set assignedProviderId only if still unclaimed.
        // If another concurrent accept already set it, 0 rows update → conflict.
        const claimed = await tx.update(directAssignmentsTable)
          .set({ status: "accepted", assignedProviderId: pid })
          .where(and(
            eq(directAssignmentsTable.id, assignmentId),
            eq(directAssignmentsTable.status, "invited"),
            isNull(directAssignmentsTable.assignedProviderId),
          ))
          .returning({ id: directAssignmentsTable.id });
        if (claimed.length === 0) {
          throw Object.assign(new Error("ALREADY_CLAIMED"), { httpStatus: 409 });
        }

        // Step 2: Accept the winner's invite FIRST (conditional on still being 'invited').
        // Must happen before the lockout so the lockout WHERE status='invited' doesn't
        // overwrite the winner's row with 'locked_out' before we can set it to 'accepted'.
        const inviteAccepted = await tx.update(directAssignmentInvitesTable)
          .set({ status: "accepted", respondedAt: now })
          .where(and(
            eq(directAssignmentInvitesTable.id, row.invite.id),
            eq(directAssignmentInvitesTable.status, "invited"),
          ))
          .returning({ id: directAssignmentInvitesTable.id });
        if (inviteAccepted.length === 0) {
          // Concurrent decline won — roll back the assignment claim
          throw Object.assign(new Error("ALREADY_CLAIMED"), { httpStatus: 409 });
        }

        // Step 3: Lock out all remaining invited providers (winner's is now 'accepted', safe to skip)
        await tx.update(directAssignmentInvitesTable)
          .set({ status: "locked_out", respondedAt: now })
          .where(and(
            eq(directAssignmentInvitesTable.assignmentId, assignmentId),
            eq(directAssignmentInvitesTable.status, "invited"),
          ));
      } else {
        // Direct assignment — require status = 'invited' so cancelled/completed cannot be revived.
        const updated = await tx.update(directAssignmentsTable)
          .set({ status: "accepted" })
          .where(and(
            eq(directAssignmentsTable.id, assignmentId),
            eq(directAssignmentsTable.status, "invited"),
            eq(directAssignmentsTable.assignedProviderId, pid),
          ))
          .returning({ id: directAssignmentsTable.id });
        if (updated.length === 0) {
          throw Object.assign(new Error("ALREADY_CLAIMED"), { httpStatus: 409 });
        }

        // Accept the invite — conditional on still being 'invited' to detect concurrent decline
        const inviteAccepted = await tx.update(directAssignmentInvitesTable)
          .set({ status: "accepted", respondedAt: now })
          .where(and(
            eq(directAssignmentInvitesTable.id, row.invite.id),
            eq(directAssignmentInvitesTable.status, "invited"),
          ))
          .returning({ id: directAssignmentInvitesTable.id });
        if (inviteAccepted.length === 0) {
          throw Object.assign(new Error("ALREADY_CLAIMED"), { httpStatus: 409 });
        }
      }

      await tx.insert(directAssignmentAuditTable).values({
        id: generateId(), assignmentId, actor: pid, actorRole: "provider",
        action: "accept", description: "Provider accepted the assignment",
      });
    });
  } catch (e: unknown) {
    const err = e as { httpStatus?: number; message?: string };
    if (err.httpStatus === 409) {
      res.status(409).json({ error: "Another provider has already accepted this assignment" }); return;
    }
    throw e;
  }

  // Notify admin
  notifyAdmin({
    eventKey: `direct:${assignmentId}:accepted:${pid}`,
    title: "Hasi Direct — Assignment Accepted",
    body: `${row.assignment.assignmentNumber} — accepted`,
    linkPath: `/admin/direct/assignments/${assignmentId}`,
  }).catch(() => {});

  res.json({ ok: true });
});

// ─── Decline assignment ───────────────────────────────────────────────────────

router.post("/assignments/:id/decline", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);
  const row = await getInviteAndAssignment(req.params.id, pid);
  if (!row) { res.status(404).json({ error: "Not found" }); return; }
  if (row.invite.status !== "invited") {
    res.status(409).json({ error: "Invite is no longer in invited state" }); return;
  }

  const { reason } = req.body as { reason?: string };
  const now = new Date();
  const assignmentId = req.params.id;

  try {
    await db.transaction(async (tx) => {
      // ──────────────────────────────────────────────────────────────────────────
      // LOCK ORDER: assignment row first, invite row second.
      // This matches the order used in accept (assignment → invite) and in
      // admin cancellation (assignment → invites), preventing circular lock waits.
      // ──────────────────────────────────────────────────────────────────────────

      // Step 1 (direct only): conditionally update the assignment FIRST.
      // Private-opportunity decline never changes the assignment status (the job
      // stays open for the remaining invited providers), so we skip this step for
      // private_opportunity — no assignment lock is acquired, no deadlock risk.
      if (
        row.assignment.assignmentType === "direct" &&
        row.assignment.assignedProviderId === pid
      ) {
        const assignmentDeclined = await tx.update(directAssignmentsTable)
          .set({ status: "declined" })
          .where(and(
            eq(directAssignmentsTable.id, assignmentId),
            eq(directAssignmentsTable.status, "invited"),
            eq(directAssignmentsTable.assignedProviderId, pid),
          ))
          .returning({ id: directAssignmentsTable.id });
        // 0 rows → assignment was already accepted/cancelled; roll back entirely
        // so the invite is not left as declined on an accepted/cancelled job.
        if (assignmentDeclined.length === 0) {
          throw Object.assign(new Error("STATUS_CHANGED"), { httpStatus: 409 });
        }
      }

      // Step 2: conditionally update the invite (after the assignment lock is held).
      const inviteDeclined = await tx.update(directAssignmentInvitesTable)
        .set({ status: "declined", respondedAt: now, notes: reason ?? null })
        .where(and(
          eq(directAssignmentInvitesTable.id, row.invite.id),
          eq(directAssignmentInvitesTable.status, "invited"),
        ))
        .returning({ id: directAssignmentInvitesTable.id });
      if (inviteDeclined.length === 0) {
        throw Object.assign(new Error("INVITE_GONE"), { httpStatus: 409 });
      }

      await tx.insert(directAssignmentAuditTable).values({
        id: generateId(), assignmentId, actor: pid, actorRole: "provider",
        action: "decline", description: reason ? `Provider declined: ${reason}` : "Provider declined the assignment",
      });
    });
  } catch (e: unknown) {
    const err = e as { httpStatus?: number };
    if (err.httpStatus === 409) {
      res.status(409).json({ error: "Invite is no longer in invited state" }); return;
    }
    throw e;
  }

  notifyAdmin({
    eventKey: `direct:${assignmentId}:declined:${pid}`,
    title: "Hasi Direct — Assignment Declined",
    body: `${row.assignment.assignmentNumber} — declined`,
    linkPath: `/admin/direct/assignments/${assignmentId}`,
  }).catch(() => {});

  res.json({ ok: true });
});

// ─── Start assignment (accepted → in_progress) ───────────────────────────────

router.post("/assignments/:id/start", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);
  const row = await getInviteAndAssignment(req.params.id, pid);
  if (!row) { res.status(404).json({ error: "Not found" }); return; }
  if (row.assignment.status !== "accepted") {
    res.status(409).json({ error: "Assignment must be in accepted state to start" }); return;
  }
  if (row.assignment.assignedProviderId !== pid) {
    res.status(403).json({ error: "You are not the assigned provider for this assignment" }); return;
  }

  const startUpdated = await db.update(directAssignmentsTable)
    .set({ status: "in_progress" })
    .where(and(
      eq(directAssignmentsTable.id, req.params.id),
      eq(directAssignmentsTable.status, "accepted"),
      eq(directAssignmentsTable.assignedProviderId, pid),
    ))
    .returning({ id: directAssignmentsTable.id });

  if (startUpdated.length === 0) {
    res.status(409).json({ error: "Assignment status has changed" }); return;
  }

  await db.insert(directAssignmentAuditTable).values({
    id: generateId(), assignmentId: req.params.id, actor: pid, actorRole: "provider",
    action: "start", description: "Provider started work on the assignment",
  });

  notifyAdmin({
    eventKey: `direct:${req.params.id}:started`,
    title: "Hasi Direct — Work Started",
    body: `${row.assignment.assignmentNumber} — work started`,
    linkPath: `/admin/direct/assignments/${req.params.id}`,
  }).catch(() => {});

  res.json({ ok: true });
});

// ─── Add progress note ────────────────────────────────────────────────────────

router.post("/assignments/:id/progress", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);
  const row = await getInviteAndAssignment(req.params.id, pid);
  if (!row) { res.status(404).json({ error: "Not found" }); return; }
  if (!["in_progress", "changes_requested"].includes(row.assignment.status)) {
    res.status(409).json({ error: "Assignment must be in_progress or changes_requested to add progress notes" }); return;
  }
  if (row.assignment.assignedProviderId !== pid) {
    res.status(403).json({ error: "You are not the assigned provider for this assignment" }); return;
  }

  const { text, imageUrls } = req.body as { text?: string; imageUrls?: string[] };
  if (!text?.trim()) { res.status(400).json({ error: "Progress note text is required" }); return; }

  const assignmentId = req.params.id;
  let savedNote: { id: string; text: string; imagesJson: string[]; createdAt: string } | null = null;

  try {
    await db.transaction(async (tx) => {
      // Re-read inside transaction with FOR UPDATE row lock to serialize concurrent note appends
      // and prevent writing after a terminal transition.
      const [current] = await tx.select({ progressNotesJson: directAssignmentsTable.progressNotesJson })
        .from(directAssignmentsTable)
        .where(and(
          eq(directAssignmentsTable.id, assignmentId),
          inArray(directAssignmentsTable.status, ["in_progress", "changes_requested"]),
          eq(directAssignmentsTable.assignedProviderId, pid),
        ))
        .for("update")
        .limit(1);

      if (!current) throw Object.assign(new Error("STATUS_CHANGED"), { httpStatus: 409 });

      let notes: Array<{ id: string; text: string; imagesJson: string[]; createdAt: string }> = [];
      try { notes = JSON.parse(current.progressNotesJson ?? "[]"); } catch { notes = []; }

      savedNote = { id: generateId(), text: text!.trim(), imagesJson: imageUrls ?? [], createdAt: new Date().toISOString() };
      notes.push(savedNote);

      await tx.update(directAssignmentsTable)
        .set({ progressNotesJson: JSON.stringify(notes) })
        .where(and(
          eq(directAssignmentsTable.id, assignmentId),
          inArray(directAssignmentsTable.status, ["in_progress", "changes_requested"]),
          eq(directAssignmentsTable.assignedProviderId, pid),
        ));

      await tx.insert(directAssignmentAuditTable).values({
        id: generateId(), assignmentId, actor: pid, actorRole: "provider",
        action: "progress_note", description: `Progress note added: "${text!.trim().slice(0, 80)}${text!.trim().length > 80 ? "…" : ""}"`,
      });
    });
  } catch (e: unknown) {
    const err = e as { httpStatus?: number };
    if (err.httpStatus === 409) { res.status(409).json({ error: "Assignment status has changed" }); return; }
    throw e;
  }

  res.json({ ok: true, note: savedNote });
});

// ─── Submit completion ────────────────────────────────────────────────────────

router.post("/assignments/:id/complete", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);
  const row = await getInviteAndAssignment(req.params.id, pid);
  if (!row) { res.status(404).json({ error: "Not found" }); return; }
  if (!["in_progress", "changes_requested"].includes(row.assignment.status)) {
    res.status(409).json({ error: "Assignment must be in_progress or changes_requested to submit completion" }); return;
  }
  if (row.assignment.assignedProviderId !== pid) {
    res.status(403).json({ error: "You are not the assigned provider for this assignment" }); return;
  }

  const { finalAmount, completionDate, description, imageUrls, breakdown } =
    req.body as {
      finalAmount?: number;
      completionDate?: string;
      description?: string;
      imageUrls?: string[];
      breakdown?: Array<{ label: string; amount: number }>;
    };

  const parsedFinalAmount = Number(finalAmount);
  if (!Number.isFinite(parsedFinalAmount) || parsedFinalAmount <= 0) {
    res.status(400).json({ error: "A valid positive final amount is required" }); return;
  }
  if (!completionDate) {
    res.status(400).json({ error: "Completion date is required" }); return;
  }
  if (!description?.trim()) {
    res.status(400).json({ error: "A description of the work done is required" }); return;
  }
  if (isVagueDescription(description)) {
    res.status(400).json({ error: "Please provide a more detailed description of the work completed (be specific about what was done)" }); return;
  }
  if (!imageUrls || imageUrls.length === 0) {
    res.status(400).json({ error: "At least one completion photo is required" }); return;
  }

  const now = new Date();
  const completeUpdated = await db.update(directAssignmentsTable)
    .set({
      status: "provider_marked_complete",
      completionFinalAmount: parsedFinalAmount,
      completionDate,
      completionDescription: description.trim(),
      completionImagesJson: JSON.stringify(imageUrls),
      completionBreakdownJson: JSON.stringify(breakdown ?? []),
      completionSubmittedAt: now,
      // Clear any previous changes_requested data
      changesRequestedNotes: null,
      changesRequestedAt: null,
    })
    .where(and(
      eq(directAssignmentsTable.id, req.params.id),
      inArray(directAssignmentsTable.status, ["in_progress", "changes_requested"]),
      eq(directAssignmentsTable.assignedProviderId, pid),
    ))
    .returning({ id: directAssignmentsTable.id });

  if (completeUpdated.length === 0) {
    res.status(409).json({ error: "Assignment status has changed" }); return;
  }

  await db.insert(directAssignmentAuditTable).values({
    id: generateId(), assignmentId: req.params.id, actor: pid, actorRole: "provider",
    action: "submit_completion",
    description: `Completion submitted. Amount: ${finalAmount}. Photos: ${imageUrls.length}`,
  });

  // Notify admin
  notifyAdmin({
    eventKey: `direct:${req.params.id}:completion_submitted:${now.getTime()}`,
    title: "Hasi Direct — Completion Submitted",
    body: `${row.assignment.assignmentNumber} — completion submitted`,
    linkPath: `/admin/direct/assignments/${req.params.id}`,
  }).catch(() => {});

  res.json({ ok: true });
});

// ─── Request clarification from admin ────────────────────────────────────────

router.post("/assignments/:id/clarification", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);
  const row = await getInviteAndAssignment(req.params.id, pid);
  if (!row) { res.status(404).json({ error: "Not found" }); return; }
  if (row.assignment.assignedProviderId !== pid) {
    res.status(403).json({ error: "You are not the assigned provider for this assignment" }); return;
  }

  const { message } = req.body as { message?: string };
  if (!message?.trim()) { res.status(400).json({ error: "Message is required" }); return; }

  await db.insert(directAssignmentAuditTable).values({
    id: generateId(), assignmentId: req.params.id, actor: pid, actorRole: "provider",
    action: "clarification_request",
    description: `Provider requested clarification: "${message.trim().slice(0, 160)}${message.trim().length > 160 ? "…" : ""}"`,
  });

  notifyAdmin({
    eventKey: `direct:${req.params.id}:clarification:${Date.now()}`,
    title: "Hasi Direct — Clarification Requested",
    body: `${row.assignment.assignmentNumber}: provider has a question`,
    linkPath: `/admin/direct/assignments/${req.params.id}`,
  }).catch(() => {});

  res.json({ ok: true });
});

// ─── Report a problem ─────────────────────────────────────────────────────────

router.post("/assignments/:id/problem", async (req, res) => {
  const pid = providerId(req as unknown as AuthenticatedRequest);
  const row = await getInviteAndAssignment(req.params.id, pid);
  if (!row) { res.status(404).json({ error: "Not found" }); return; }
  if (row.assignment.assignedProviderId !== pid) {
    res.status(403).json({ error: "You are not the assigned provider for this assignment" }); return;
  }

  const { message } = req.body as { message?: string };
  if (!message?.trim()) { res.status(400).json({ error: "Message is required" }); return; }

  await db.insert(directAssignmentAuditTable).values({
    id: generateId(), assignmentId: req.params.id, actor: pid, actorRole: "provider",
    action: "problem_report",
    description: `Provider reported a problem: "${message.trim().slice(0, 160)}${message.trim().length > 160 ? "…" : ""}"`,
  });

  notifyAdmin({
    eventKey: `direct:${req.params.id}:problem:${Date.now()}`,
    title: "Hasi Direct — Problem Reported",
    body: `${row.assignment.assignmentNumber}: provider reported a problem`,
    linkPath: `/admin/direct/assignments/${req.params.id}`,
  }).catch(() => {});

  res.json({ ok: true });
});

// GET /api/provider/direct/eligible-jobs
// Returns admin-approved assignments that are ready to be included in a direct invoice
router.get("/eligible-jobs", async (req, res) => {
  const pid = (req as unknown as AuthenticatedRequest).auth?.providerId ?? "";
  const rows = await db
    .select({
      eligibleJob: directEligibleJobsTable,
      assignmentNumber: directAssignmentsTable.assignmentNumber,
      propertyName: directAssignmentsTable.propertyName,
      assignmentType: directAssignmentsTable.assignmentType,
      orgName: directClientOrganizationsTable.name,
    })
    .from(directEligibleJobsTable)
    .leftJoin(directAssignmentsTable, eq(directEligibleJobsTable.assignmentId, directAssignmentsTable.id))
    .leftJoin(directClientOrganizationsTable, eq(directEligibleJobsTable.clientOrgId, directClientOrganizationsTable.id))
    .where(and(
      eq(directEligibleJobsTable.providerId, pid),
      isNull(directEligibleJobsTable.invoicedAt),
    ))
    .orderBy(desc(directEligibleJobsTable.eligibleAt));

  res.json(rows.map(r => ({
    ...r.eligibleJob,
    assignmentNumber: r.assignmentNumber,
    propertyName: r.propertyName,
    assignmentType: r.assignmentType,
    clientOrgName: r.orgName,
  })));
});

export default router;

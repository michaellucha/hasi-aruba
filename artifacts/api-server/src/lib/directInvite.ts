/**
 * Inviting providers to a Hasi Direct assignment: the code POST /api/admin/direct/assignments/:id/invite
 * runs (moved here unchanged from routes/admin-direct.ts) so hands-off offers (lib/orgHandsOff.ts) send
 * exactly the same invite: the invite row, draft → invited with the first provider pre-assigned, the
 * audit row, and the provider's bell, email and WhatsApp job card (Accept / Decline).
 */
import { and, count, eq, inArray } from "drizzle-orm";
import {
  db, directAssignmentAuditTable, directAssignmentInvitesTable, directAssignmentsTable, directClientOrganizationsTable,
  providerAccountsTable, providerProfilesTable,
} from "@workspace/db";
import { directAssignmentInviteEmail, sendEmail } from "./email";
import { notify } from "./notify";
import { providerEnabledForOrg } from "./directAccess";
import { generateId } from "./tokens";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Exec = typeof db | Tx;

/** The provider's bell (mirrored to WhatsApp as the job card) and the invite email. */
export async function notifyProviderInvited(
  pid: string,
  assignmentId: string,
  assignmentNumber: string,
  propertyName: string,
  title: string,
  orgName: string,
): Promise<void> {
  // Resolve provider email (prefer account email, fall back to profile email)
  const [pRow] = await db
    .select({ profileEmail: providerProfilesTable.email, accountEmail: providerAccountsTable.email })
    .from(providerProfilesTable)
    .leftJoin(providerAccountsTable, eq(providerProfilesTable.accountId, providerAccountsTable.id))
    .where(eq(providerProfilesTable.id, pid))
    .limit(1);
  const email = pRow?.accountEmail ?? pRow?.profileEmail;

  notify({
    recipientType: "provider",
    recipientId: pid,
    eventKey: `direct:${assignmentId}:invite:${pid}`,
    title: "New Hasi Direct Assignment",
    body: `${assignmentNumber} — new private assignment`,
    linkPath: `/provider/direct/${assignmentId}`,
  }).catch(() => {});

  if (email) {
    const html = directAssignmentInviteEmail(
      "en", assignmentNumber, propertyName, title, orgName,
      `${process.env.PUBLIC_APP_URL ?? "https://hasiaruba.com"}/provider/direct/${assignmentId}`,
    );
    sendEmail({
      to: email,
      subject: `New Hasi Direct assignment — ${assignmentNumber}`,
      html,
    }).catch(() => {});
  }
}

export type InviteResult =
  | { kind: "not_found" }
  | { kind: "bad_state"; status: string }
  | { kind: "not_enabled"; providerIds: string[] }
  | { kind: "ok"; newProviders: string[]; alreadyExisted: number };

/**
 * The database part of an invite (checks, invite rows, draft → invited, audit). `exec` may be a
 * transaction (hands-off offers hold the assignment row while they invite). Notify afterwards with
 * `notifyInvited` (outside the transaction).
 */
export async function inviteProvidersDb(exec: Exec, assignmentId: string, providerIds: string[], audit: { actor: string; actorRole: string }): Promise<InviteResult> {
  const [assignment] = await exec.select().from(directAssignmentsTable).where(eq(directAssignmentsTable.id, assignmentId)).limit(1);
  if (!assignment) return { kind: "not_found" };

  // Only allow inviting providers when the assignment is in draft or invited state.
  // After acceptance, completion, cancellation, or invoicing, adding new invitees
  // would expose private job data to providers who can never act on the assignment.
  const INVITE_ALLOWED_STATES = ["draft", "invited"];
  if (!INVITE_ALLOWED_STATES.includes(assignment.status)) return { kind: "bad_state", status: assignment.status };

  // Only providers on the organization's enabled list can be offered its jobs.
  const notEnabled: string[] = [];
  for (const p of providerIds) if (!(await providerEnabledForOrg(p, assignment.clientOrgId))) notEnabled.push(p);
  if (notEnabled.length > 0) return { kind: "not_enabled", providerIds: notEnabled };

  // Check which providers are already invited
  const existing = await exec.select({ pid: directAssignmentInvitesTable.providerId })
    .from(directAssignmentInvitesTable)
    .where(and(eq(directAssignmentInvitesTable.assignmentId, assignmentId), inArray(directAssignmentInvitesTable.providerId, providerIds)));
  const existingPids = new Set(existing.map(e => e.pid));
  const newProviders = providerIds.filter(p => !existingPids.has(p));

  if (newProviders.length > 0) {
    await exec.insert(directAssignmentInvitesTable).values(
      newProviders.map(pid => ({ id: generateId(), assignmentId, providerId: pid, status: "invited" }))
    );
  }

  // Promote draft → invited if needed
  if (assignment.status === "draft") {
    await exec.update(directAssignmentsTable).set({ status: "invited" }).where(eq(directAssignmentsTable.id, assignmentId));
    // For all non-competitive (non-private_opportunity) assignments, pre-assign the first invited provider
    if (assignment.assignmentType !== "private_opportunity" && !assignment.assignedProviderId && newProviders.length > 0) {
      await exec.update(directAssignmentsTable).set({ assignedProviderId: newProviders[0] }).where(eq(directAssignmentsTable.id, assignmentId));
    }
  }

  await exec.insert(directAssignmentAuditTable).values({
    id: generateId(), assignmentId, actor: audit.actor, actorRole: audit.actorRole, action: "invite_providers",
    description: `Invited ${newProviders.length} provider(s): ${newProviders.join(", ")}`,
  });
  return { kind: "ok", newProviders, alreadyExisted: existingPids.size };
}

export type RemoveInviteResult =
  | { kind: "ok"; providerId: string }
  | { kind: "not_found" }
  | { kind: "invalid_state" }
  | { kind: "already_responded" };

/**
 * Removes a pending invite (DELETE /api/admin/direct/assignments/:id/invites/:inviteId, moved here
 * unchanged): the provider can no longer accept it; with no invite left the assignment goes back to
 * draft and loses the pre-assigned provider. Hands-off offers withdraw an unanswered offer this way.
 */
export async function removePendingInvite(assignmentId: string, inviteId: string, audit: { actor: string; actorRole: string; description?: (providerId: string) => string }): Promise<RemoveInviteResult> {
  // Existence pre-check outside the transaction so we can return 404 vs 409 clearly.
  // The invite status may change between here and the transaction, but that is handled
  // inside the transaction via conditional DELETE + returning().
  const [existing] = await db
    .select({ id: directAssignmentInvitesTable.id })
    .from(directAssignmentInvitesTable)
    .where(and(
      eq(directAssignmentInvitesTable.id, inviteId),
      eq(directAssignmentInvitesTable.assignmentId, assignmentId),
    ))
    .limit(1);
  if (!existing) return { kind: "not_found" };

  let removed = "";
  try {
    await db.transaction(async (tx) => {
      // ── Step 1: Lock assignment row FIRST and enforce state guard ──────────────
      // This matches the assignment-then-invite lock order used by the provider
      // accept/decline path, preventing deadlock on concurrent operations.
      // Touching updatedAt acquires a real row lock without changing business state.
      const now = new Date();
      const [lockedAssignment] = await tx
        .update(directAssignmentsTable)
        .set({ updatedAt: now })
        .where(and(
          eq(directAssignmentsTable.id, assignmentId),
          inArray(directAssignmentsTable.status, ["draft", "invited"] as string[]),
        ))
        .returning({
          status: directAssignmentsTable.status,
          assignedProviderId: directAssignmentsTable.assignedProviderId,
        });

      if (!lockedAssignment) {
        // Assignment is in a terminal/active state where invite removal is not allowed.
        throw Object.assign(new Error("INVALID_STATE"), { httpStatus: 409 });
      }

      // ── Step 2: Conditionally delete the invite (still holding the assignment lock) ──
      // If the provider responded concurrently, the DELETE returns 0 rows → 409.
      const deleted = await tx
        .delete(directAssignmentInvitesTable)
        .where(and(
          eq(directAssignmentInvitesTable.id, inviteId),
          eq(directAssignmentInvitesTable.assignmentId, assignmentId),
          eq(directAssignmentInvitesTable.status, "invited"),
        ))
        .returning({ providerId: directAssignmentInvitesTable.providerId });

      if (deleted.length === 0) {
        throw Object.assign(new Error("ALREADY_RESPONDED"), { httpStatus: 409 });
      }

      const removedProviderId = deleted[0].providerId;
      removed = removedProviderId;

      // ── Step 3: Apply derived assignment state updates ─────────────────────────
      const [{ remaining }] = await tx
        .select({ remaining: count() })
        .from(directAssignmentInvitesTable)
        .where(eq(directAssignmentInvitesTable.assignmentId, assignmentId));

      const asgUpdates: Record<string, unknown> = {};
      if (remaining === 0 && lockedAssignment.status === "invited") asgUpdates.status = "draft";
      if (lockedAssignment.assignedProviderId === removedProviderId) asgUpdates.assignedProviderId = null;

      if (Object.keys(asgUpdates).length > 0) {
        await tx
          .update(directAssignmentsTable)
          .set(asgUpdates as Partial<typeof directAssignmentsTable.$inferInsert>)
          .where(eq(directAssignmentsTable.id, assignmentId));
      }

      // ── Step 4: Audit ──────────────────────────────────────────────────────────
      await tx.insert(directAssignmentAuditTable).values({
        id: generateId(), assignmentId, actor: audit.actor, actorRole: audit.actorRole,
        action: "remove_invite",
        description: audit.description ? audit.description(removedProviderId) : `Removed invite for provider ${removedProviderId}`,
      });
    });
  } catch (err: unknown) {
    const httpStatus = (err as { httpStatus?: number }).httpStatus;
    if (httpStatus === 409) {
      return (err as Error).message === "INVALID_STATE" ? { kind: "invalid_state" } : { kind: "already_responded" };
    }
    throw err;
  }
  return { kind: "ok", providerId: removed };
}

/** Notify each newly invited provider (fire-and-forget), as the admin invite does. */
export async function notifyInvited(assignmentId: string, newProviders: string[]): Promise<void> {
  if (newProviders.length === 0) return;
  const [aRow] = await db
    .select({
      assignmentNumber: directAssignmentsTable.assignmentNumber,
      propertyName: directAssignmentsTable.propertyName,
      title: directAssignmentsTable.title,
      orgName: directClientOrganizationsTable.name,
    })
    .from(directAssignmentsTable)
    .leftJoin(directClientOrganizationsTable, eq(directAssignmentsTable.clientOrgId, directClientOrganizationsTable.id))
    .where(eq(directAssignmentsTable.id, assignmentId))
    .limit(1);
  if (aRow) {
    for (const pid of newProviders) {
      notifyProviderInvited(
        pid, assignmentId, aRow.assignmentNumber, aRow.propertyName, aRow.title, aRow.orgName ?? "",
      ).catch(() => {});
    }
  }
}

/**
 * Auto-release helper: finds requests whose early-access window has expired
 * and releases them to all regular matching providers.
 */
import { db, customerRequestsTable, requestProviderInvitesTable, requestOpportunityEventsTable, providerProfilesTable, providerServicesTable, providerAreasTable, providerAccountsTable, serviceCategoriesTable, arubaAreasTable, platformSettingsTable, providerResponsesTable, providerAgreementsTable } from "@workspace/db";
import { eq, and, lt, isNotNull, isNull, count, sql } from "drizzle-orm";
import { generateId, generateSecureToken } from "./tokens";
import { sendEmail, generalReleaseOpportunityEmail } from "./email";
import { logger } from "./logger";
import { AGREEMENT_VERSION } from "./agreement";
import { notify, notifyAdmin } from "./notify";

/**
 * Release a specific request to all regular matching providers (not already invited).
 * Safe to call multiple times — checks earlyAccessReleased flag first.
 */
export async function triggerGeneralRelease(requestId: string): Promise<void> {
  const [request] = await db.select()
    .from(customerRequestsTable)
    .where(eq(customerRequestsTable.id, requestId))
    .limit(1);

  if (!request || request.earlyAccessReleased) return;

  // Do not release providers while an admin pause or an active inspection is set
  if (request.autoReleasePaused || request.matchingPausedForInspection) return;

  // Atomically claim the release slot — only the process whose UPDATE returns a row proceeds.
  // This prevents two concurrent callers (interval + manual) from both releasing.
  // autoReleasePaused = false is part of the WHERE so an inspection accepted between the
  // read above and this UPDATE prevents the claim from succeeding.
  const claimed = await db.update(customerRequestsTable)
    .set({ earlyAccessReleased: true })
    .where(and(
      eq(customerRequestsTable.id, requestId),
      eq(customerRequestsTable.earlyAccessReleased, false),
      eq(customerRequestsTable.autoReleasePaused, false),
      eq(customerRequestsTable.matchingPausedForInspection, false),
    ))
    .returning({ id: customerRequestsTable.id });

  // If another caller already set the flag, or an inspection was accepted concurrently,
  // claimed will be empty — bail out.
  if (claimed.length === 0) return;

  // ALL post-claim work is wrapped in one try/catch.
  // Any failure — event logging, provider discovery, invite creation, or anything else —
  // resets earlyAccessReleased so the scheduler can pick the request up and retry.
  try {
    // Re-read pause flag after the claim — an inspection accepted between the claim UPDATE
    // and this point must still stop general release (the claim alone is insufficient because
    // the invite loop runs after it).
    const [postClaimCheck] = await db.select({
        autoReleasePaused: customerRequestsTable.autoReleasePaused,
        matchingPausedForInspection: customerRequestsTable.matchingPausedForInspection,
      })
      .from(customerRequestsTable)
      .where(eq(customerRequestsTable.id, requestId))
      .limit(1);
    if (postClaimCheck?.autoReleasePaused || postClaimCheck?.matchingPausedForInspection) {
      logger.info({ requestId }, "triggerGeneralRelease: abort after claim — matching was paused concurrently");
      // Reset the claim so the scheduler retries when matching reopens
      await db.update(customerRequestsTable)
        .set({ earlyAccessReleased: false })
        .where(eq(customerRequestsTable.id, requestId))
        .catch(e => logger.error({ e }, "Failed to reset earlyAccessReleased after post-claim pause detection"));
      return;
    }

    // Log event — idempotent: check before inserting to handle retries after flag reset
    const alreadyLogged = await db.select({ id: requestOpportunityEventsTable.id })
      .from(requestOpportunityEventsTable)
      .where(and(eq(requestOpportunityEventsTable.requestId, requestId), eq(requestOpportunityEventsTable.eventType, "general_release_triggered")))
      .limit(1);
    if (alreadyLogged.length === 0) {
      await db.insert(requestOpportunityEventsTable).values({
        id: generateId(), requestId, providerId: null, eventType: "general_release_triggered",
      });
    }

    // Find providers already invited (including early-access ones)
    const alreadyInvited = await db.select({ pid: requestProviderInvitesTable.providerId })
      .from(requestProviderInvitesTable)
      .where(eq(requestProviderInvitesTable.requestId, requestId));
    const alreadyInvitedIds = new Set(alreadyInvited.map(r => r.pid));

    // Find category-matching providers
    const catProviders = await db.select({ pid: providerServicesTable.providerId })
      .from(providerServicesTable)
      .where(eq(providerServicesTable.categoryId, request.categoryId));
    const catIds = new Set(catProviders.map(r => r.pid));

    // Area-matching providers
    const areaProviders = await db.select({ pid: providerAreasTable.providerId })
      .from(providerAreasTable)
      .where(eq(providerAreasTable.areaId, request.areaId));
    const areaIds = new Set(areaProviders.map(r => r.pid));

    // Eligible: category match AND (area match OR servesAllAruba) AND not already invited
    const candidateIds = [...catIds].filter(id => areaIds.has(id) && !alreadyInvitedIds.has(id));
    const allAruba = await db.select({ id: providerProfilesTable.id })
      .from(providerProfilesTable)
      .where(and(eq(providerProfilesTable.servesAllAruba, true), eq(providerProfilesTable.status, "active"), eq(providerProfilesTable.isPaused, false)));
    const allArubaIds = new Set(allAruba.map(r => r.id));
    const catAllAruba = [...catIds].filter(id => allArubaIds.has(id) && !alreadyInvitedIds.has(id));
    const allCandidates = [...new Set([...candidateIds, ...catAllAruba])];

    // Load category/area names for email (best-effort, no throw)
    const [settings] = await db.select().from(platformSettingsTable).where(eq(platformSettingsTable.id, "singleton")).limit(1).catch(() => [null]);
    const publicUrl = (settings as any)?.hasiPublicUrl ?? "https://hasiaruba.com";
    const targetValidOptions: number = (settings as any)?.targetValidOptions ?? 3;
    const maxActiveInvitations: number = (settings as any)?.maxActiveInvitations ?? 6;
    const [categoryRow] = await db.select({ name: serviceCategoriesTable.name }).from(serviceCategoriesTable).where(eq(serviceCategoriesTable.id, request.categoryId)).limit(1).catch(() => []);
    const [areaRow] = await db.select({ name: arubaAreasTable.name }).from(arubaAreasTable).where(eq(arubaAreasTable.id, request.areaId)).limit(1).catch(() => []);

    for (const pid of allCandidates) {
      // Invitation cap: stop inviting if we already have enough approved responses
      const [capRow] = await db.select({ cnt: count(providerResponsesTable.id) })
        .from(providerResponsesTable)
        .where(and(
          eq(providerResponsesTable.requestId, requestId),
          sql`${providerResponsesTable.status} IN ('approved', 'selected')`,
        ));
      if (Number(capRow?.cnt ?? 0) >= targetValidOptions) {
        logger.info({ requestId, targetValidOptions }, "Invitation cap reached — stopping general release invites");
        break;
      }

      // DB unique constraint (request_id, provider_id) prevents true duplicates;
      // this early check avoids a round-trip on the happy path.
      const existing = await db.select({ id: requestProviderInvitesTable.id })
        .from(requestProviderInvitesTable)
        .where(and(eq(requestProviderInvitesTable.requestId, requestId), eq(requestProviderInvitesTable.providerId, pid)))
        .limit(1);
      if (existing.length > 0) continue;

      const [profile] = await db.select({ status: providerProfilesTable.status, accountId: providerProfilesTable.accountId, badgeHasiPreferred: providerProfilesTable.badgeHasiPreferred, isPaused: providerProfilesTable.isPaused })
        .from(providerProfilesTable).where(eq(providerProfilesTable.id, pid)).limit(1);
      // Preferred providers get early access but must NOT be permanently excluded from general
      // release — include them if they were not already invited during the early-access window.
      if (!profile || profile.status !== "active" || profile.isPaused) continue;

      // Skip providers who have not accepted the current platform-use agreement
      const [agr] = await db.select({ id: providerAgreementsTable.id })
        .from(providerAgreementsTable)
        .where(and(eq(providerAgreementsTable.providerId, pid), eq(providerAgreementsTable.agreementVersion, AGREEMENT_VERSION)))
        .limit(1);
      if (!agr) continue;

      const inviteToken = generateSecureToken();
      // Atomically check pause flags and insert — the FOR UPDATE row lock serializes with
      // the acceptance transaction so no invite is ever committed after matching is paused.
      let invitePaused = false;
      await db.transaction(async (tx) => {
        const lr = ((await tx.execute(sql`
          SELECT matching_paused_for_inspection, auto_release_paused
          FROM customer_requests WHERE id = ${requestId} FOR UPDATE
        `)) as any).rows?.[0] as { matching_paused_for_inspection: boolean; auto_release_paused: boolean } | undefined;
        if (lr?.matching_paused_for_inspection || lr?.auto_release_paused) {
          invitePaused = true;
          return; // no-op commit — nothing written
        }
        await tx.insert(requestProviderInvitesTable).values({
          id: generateId(), requestId, providerId: pid, inviteToken,
          expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
          sentAt: new Date(), isEarlyAccess: false,
        });
      });
      if (invitePaused) {
        logger.info({ requestId, pid }, "triggerGeneralRelease: stopped by pause detected at insert");
        await db.update(customerRequestsTable)
          .set({ earlyAccessReleased: false })
          .where(eq(customerRequestsTable.id, requestId))
          .catch(e => logger.error({ e }, "Failed to reset earlyAccessReleased after pause at insert"));
        break;
      }

      // Email: best-effort (never throws or blocks invite creation)
      if (profile.accountId) {
        const [acct] = await db.select({ email: providerAccountsTable.email, preferredLanguage: providerAccountsTable.preferredLanguage })
          .from(providerAccountsTable).where(eq(providerAccountsTable.id, profile.accountId)).limit(1);
        if (acct?.email) {
          const lang = (acct.preferredLanguage === "es" ? "es" : "en") as "en" | "es";
          const responseUrl = `${publicUrl}/provider/invites/${inviteToken}`;
          const html = generalReleaseOpportunityEmail(lang, request.requestNumber, categoryRow?.name ?? "", areaRow?.name ?? "", responseUrl);
          sendEmail({ to: acct.email, subject: lang === "es" ? `Nueva oportunidad — ${request.requestNumber}` : `New opportunity — ${request.requestNumber}`, html }).catch(() => {});
        }
      }
      // Notify provider of new opportunity (fire-and-forget)
      notify({
        recipientType: "provider",
        recipientId: pid,
        eventKey: `generalrelease:${requestId}:${pid}`,
        title: "New opportunity",
        body: `A new ${categoryRow?.name ?? "service"} request is available for you.`,
        linkPath: `/provider/invites`,
      }).catch(() => {});
    }

    logger.info({ requestId, count: allCandidates.length }, "General release triggered");
  } catch (err) {
    // Any failure after the claim — event logging, candidate discovery, invite creation, etc.
    // Reset the claim so the scheduler picks this request up on the next tick and retries.
    logger.error({ err, requestId }, "General release failed after claim — resetting flag for scheduler retry");
    await db.update(customerRequestsTable)
      .set({ earlyAccessReleased: false })
      .where(eq(customerRequestsTable.id, requestId))
      .catch(e => logger.error({ e }, "Failed to reset earlyAccessReleased flag — request may be stuck"));
    throw err;
  }
}

/**
 * Checks all un-released requests whose early-access window has expired (and are not paused),
 * PLUS any requests whose initial distribution attempt failed before setting an expiry timestamp.
 */
export async function checkAndReleaseExpiredRequests(): Promise<void> {
  const now = new Date();

  // Case 1: Preferred-window expired — release to all regular providers.
  // New requests no longer get a preferred window (they are released at once in
  // routes/requests.ts); this still releases older requests created with one.
  const expired = await db.select({ id: customerRequestsTable.id })
    .from(customerRequestsTable)
    .where(and(
      isNotNull(customerRequestsTable.earlyAccessExpiresAt),
      lt(customerRequestsTable.earlyAccessExpiresAt, now),
      eq(customerRequestsTable.autoReleasePaused, false),
      eq(customerRequestsTable.matchingPausedForInspection, false),
      eq(customerRequestsTable.earlyAccessReleased, false),
    ));

  // Case 2: Distribution was attempted but no expiry was ever recorded (grant failed
  // before earlyAccessExpiresAt could be set) AND request hasn't been released yet.
  // earlyAccessGrantAttempted=true guards against picking up pre-feature requests.
  // autoReleasePaused=false: respect admin Pause control here exactly as for Case 1.
  // createdAt < now-2min: grace period — skip requests that were just created, because
  // the initial release in routes/requests.ts may still be in flight. A 2-minute
  // window is well beyond any normal DB operation, so the scheduler does not race it
  // (triggerGeneralRelease is also guarded by an atomic claim).
  const graceCutoff = new Date(now.getTime() - 2 * 60 * 1000);
  const stuckRequests = await db.select({ id: customerRequestsTable.id })
    .from(customerRequestsTable)
    .where(and(
      eq(customerRequestsTable.earlyAccessGrantAttempted, true),
      eq(customerRequestsTable.earlyAccessReleased, false),
      eq(customerRequestsTable.autoReleasePaused, false),
      eq(customerRequestsTable.matchingPausedForInspection, false),
      isNull(customerRequestsTable.earlyAccessExpiresAt),
      lt(customerRequestsTable.createdAt, graceCutoff),
    ));

  const allIds = [...new Set([...expired.map(r => r.id), ...stuckRequests.map(r => r.id)])];

  for (const id of allIds) {
    try {
      await triggerGeneralRelease(id);
    } catch (err) {
      logger.error({ err, requestId: id }, "Failed to auto-release request");
    }
  }
}

/**
 * Invite additional matching providers for a request that already has some responses.
 * Unlike triggerGeneralRelease, this does NOT require earlyAccessReleased=false — it is
 * safe to call at any point when the customer wants more options.
 * Returns the count of newly invited providers.
 */
export async function inviteMoreProviders(requestId: string, opts: { anyArea?: boolean } = {}): Promise<number> {
  const [request] = await db.select()
    .from(customerRequestsTable)
    .where(eq(customerRequestsTable.id, requestId))
    .limit(1);
  if (!request) return 0;

  // Do not invite more providers while matching is paused (admin or inspection)
  if (request.autoReleasePaused || request.matchingPausedForInspection) {
    logger.info({ requestId }, "inviteMoreProviders: skipped — matching is paused");
    return 0;
  }

  try {
    const [settings] = await db.select().from(platformSettingsTable).where(eq(platformSettingsTable.id, "singleton")).limit(1).catch(() => [null]);
    const publicUrl = (settings as any)?.hasiPublicUrl ?? "https://hasiaruba.com";
    const maxActiveInvitations: number = (settings as any)?.maxActiveInvitations ?? 6;

    const [categoryRow] = await db.select({ name: serviceCategoriesTable.name })
      .from(serviceCategoriesTable).where(eq(serviceCategoriesTable.id, request.categoryId)).limit(1).catch(() => []);
    const [areaRow] = await db.select({ name: arubaAreasTable.name })
      .from(arubaAreasTable).where(eq(arubaAreasTable.id, request.areaId)).limit(1).catch(() => []);

    // Providers already invited (any status — avoids re-inviting decliners)
    const alreadyInvited = await db.select({ pid: requestProviderInvitesTable.providerId })
      .from(requestProviderInvitesTable)
      .where(eq(requestProviderInvitesTable.requestId, requestId));
    const alreadyInvitedIds = new Set(alreadyInvited.map(r => r.pid));

    // Check current active invitation count
    const [inviteCount] = await db.select({ cnt: count(requestProviderInvitesTable.id) })
      .from(requestProviderInvitesTable)
      .where(and(eq(requestProviderInvitesTable.requestId, requestId), eq(requestProviderInvitesTable.status, "pending")));
    const activeCount = Number(inviteCount?.cnt ?? 0);
    const slotsAvailable = Math.max(0, maxActiveInvitations - activeCount);
    if (slotsAvailable === 0) {
      logger.info({ requestId, maxActiveInvitations, activeCount }, "inviteMoreProviders: invitation cap reached — no new invites sent");
      return 0;
    }

    // Category-matching providers
    const catProviders = await db.select({ pid: providerServicesTable.providerId })
      .from(providerServicesTable)
      .where(eq(providerServicesTable.categoryId, request.categoryId));
    const catIds = new Set(catProviders.map(r => r.pid));

    // Area-matching providers
    const areaProviders = await db.select({ pid: providerAreasTable.providerId })
      .from(providerAreasTable)
      .where(eq(providerAreasTable.areaId, request.areaId));
    const areaIds = new Set(areaProviders.map(r => r.pid));

    // All-Aruba providers in the category
    const allAruba = await db.select({ id: providerProfilesTable.id })
      .from(providerProfilesTable)
      .where(and(eq(providerProfilesTable.servesAllAruba, true), eq(providerProfilesTable.status, "active"), eq(providerProfilesTable.isPaused, false)));
    const allArubaIds = new Set(allAruba.map(r => r.id));

    const candidateIds = [...catIds].filter(id => areaIds.has(id) && !alreadyInvitedIds.has(id));
    const catAllAruba = [...catIds].filter(id => allArubaIds.has(id) && !alreadyInvitedIds.has(id));
    // anyArea (lib/publicRequestFollowUp: nobody in the area answered or matched): the category only,
    // the area's own providers first.
    const allCandidates = [...new Set([...candidateIds, ...catAllAruba, ...(opts.anyArea ? [...catIds].filter(id => !alreadyInvitedIds.has(id)) : [])])];

    // Re-read pause flag before the loop to catch any inspection acceptance that occurred
    // during the setup queries above (candidate discovery, settings fetch, etc.)
    const [freshCheck] = await db.select({
        autoReleasePaused: customerRequestsTable.autoReleasePaused,
        matchingPausedForInspection: customerRequestsTable.matchingPausedForInspection,
      })
      .from(customerRequestsTable)
      .where(eq(customerRequestsTable.id, requestId))
      .limit(1);
    if (freshCheck?.autoReleasePaused || freshCheck?.matchingPausedForInspection) {
      logger.info({ requestId }, "inviteMoreProviders: abort before loop — matching was paused concurrently");
      return 0;
    }

    let invited = 0;
    for (const pid of allCandidates) {
      if (invited >= slotsAvailable) break;

      const [profile] = await db.select({ status: providerProfilesTable.status, accountId: providerProfilesTable.accountId, isPaused: providerProfilesTable.isPaused })
        .from(providerProfilesTable).where(eq(providerProfilesTable.id, pid)).limit(1);
      if (!profile || profile.status !== "active" || profile.isPaused) continue;

      // Must have accepted the current platform agreement
      const [agr] = await db.select({ id: providerAgreementsTable.id })
        .from(providerAgreementsTable)
        .where(and(eq(providerAgreementsTable.providerId, pid), eq(providerAgreementsTable.agreementVersion, AGREEMENT_VERSION)))
        .limit(1);
      if (!agr) continue;

      const inviteToken = generateSecureToken();
      // Atomically check pause flags and insert — the FOR UPDATE row lock serializes with
      // the acceptance transaction so no invite is ever committed after matching is paused.
      let invitePaused = false;
      let inviteInserted = false;
      try {
        await db.transaction(async (tx) => {
          const lr = ((await tx.execute(sql`
            SELECT matching_paused_for_inspection, auto_release_paused
            FROM customer_requests WHERE id = ${requestId} FOR UPDATE
          `)) as any).rows?.[0] as { matching_paused_for_inspection: boolean; auto_release_paused: boolean } | undefined;
          if (lr?.matching_paused_for_inspection || lr?.auto_release_paused) {
            invitePaused = true;
            return; // no-op commit
          }
          await tx.insert(requestProviderInvitesTable).values({
            id: generateId(), requestId, providerId: pid, inviteToken,
            expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
            sentAt: new Date(), isEarlyAccess: false,
          });
          inviteInserted = true;
        });
      } catch { /* ignore unique constraint violations */ }
      if (invitePaused) {
        logger.info({ requestId, pid }, "inviteMoreProviders: stopped by pause detected at insert");
        break;
      }
      if (!inviteInserted) continue; // duplicate — skip to next provider

      if (profile.accountId) {
        const [acct] = await db.select({ email: providerAccountsTable.email, preferredLanguage: providerAccountsTable.preferredLanguage })
          .from(providerAccountsTable).where(eq(providerAccountsTable.id, profile.accountId)).limit(1);
        if (acct?.email) {
          const lang = (acct.preferredLanguage === "es" ? "es" : "en") as "en" | "es";
          const responseUrl = `${publicUrl}/provider/invites/${inviteToken}`;
          const html = generalReleaseOpportunityEmail(lang, request.requestNumber, categoryRow?.name ?? "", areaRow?.name ?? "", responseUrl);
          sendEmail({ to: acct.email, subject: lang === "es" ? `Nueva oportunidad — ${request.requestNumber}` : `New opportunity — ${request.requestNumber}`, html }).catch(() => {});
        }
      }
      // The bell and the WhatsApp job card, as for the first release (same event key, so never twice).
      notify({
        recipientType: "provider", recipientId: pid, eventKey: `generalrelease:${requestId}:${pid}`,
        title: "New opportunity", body: `A new ${categoryRow?.name ?? "service"} request is available for you.`, linkPath: `/provider/invites`,
      }).catch(() => {});
      invited++;
    }

    logger.info({ requestId, invited }, "inviteMoreProviders: completed");
    return invited;
  } catch (err) {
    logger.error({ err, requestId }, "inviteMoreProviders: unexpected failure");
    return 0;
  }
}

/** Start the background auto-release job (call once on server startup). */
export function startAutoReleaseJob(): void {
  // Run an immediate first check on startup so requests that expired or stalled
  // during a server restart are handled without waiting the full 60-second interval.
  checkAndReleaseExpiredRequests().catch(err =>
    logger.error({ err }, "Auto-release startup check error"),
  );

  setInterval(async () => {
    try {
      await checkAndReleaseExpiredRequests();
    } catch (err) {
      logger.error({ err }, "Auto-release job error");
    }
  }, 60 * 1000);
  logger.info("Auto-release job started (60s interval, immediate startup check)");
}

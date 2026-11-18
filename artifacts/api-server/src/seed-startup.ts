/**
 * Startup seed — runs on every server boot, idempotent.
 * Only inserts if tables are empty.
 */
import { db, pool, serviceCategoriesTable, directCategoriesTable, arubaAreasTable, adminAccountsTable, platformSettingsTable, pricingTiersTable, directClientOrganizationsTable, directAssignmentSequenceTable, directAssignmentsTable, directEligibleJobsTable, directInvoiceJobsTable, directInvoicesTable, providerInvoiceTemplatesTable, providerProfilesTable, luchaPropertiesTable, luchaPropertyCredentialsTable, orgAccountsTable, providerFeeRulesTable } from "@workspace/db";
import { eq, and, isNull, inArray, sql, count } from "drizzle-orm";
import { createHash, randomBytes, randomUUID } from "crypto";
import { logger } from "./lib/logger";
import { encryptCredential } from "./lib/credential-crypto";
import { ensureWhatsappTables } from "./lib/whatsapp/migrate";
import { categoryShortName, asLang } from "./lib/whatsapp/bot/messages";
import {
  DIRECT_CATEGORIES as DIRECT_LIST, DIRECT_CATEGORY_MERGES, DIRECT_CATEGORY_SEED, PUBLIC_CATEGORIES, PUBLIC_CATEGORY_MERGES, SERVICE_CATEGORY_SEED,
} from "./lib/serviceCategories";

// ── Idempotent schema migrations ─────────────────────────────────────────────
// These run on every boot and are safe to re-run (IF NOT EXISTS / IF column
// is nullable checks). Add new migrations here in chronological order.

async function runSchemaMigrations(): Promise<void> {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS direct_client_org_providers (
      id text PRIMARY KEY,
      client_org_id text NOT NULL REFERENCES direct_client_organizations(id) ON DELETE CASCADE,
      provider_id text NOT NULL REFERENCES provider_profiles(id) ON DELETE CASCADE,
      enabled boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS direct_client_org_providers_unique
    ON direct_client_org_providers(client_org_id, provider_id)
  `);
  await db.execute(sql`
    INSERT INTO direct_client_org_providers (id, client_org_id, provider_id)
    SELECT md5(a.client_org_id || ':' || a.assigned_provider_id),
           a.client_org_id, a.assigned_provider_id
    FROM direct_assignments a
    JOIN provider_profiles p ON p.id = a.assigned_provider_id
    WHERE a.assigned_provider_id IS NOT NULL
      AND a.status IN ('accepted', 'in_progress', 'provider_marked_complete', 'changes_requested', 'completion_rejected', 'admin_approved', 'ready_for_invoice', 'invoiced', 'completed')
    ON CONFLICT (client_org_id, provider_id) DO NOTHING
  `);
  // Once, when the provider list starts being enforced on accept: providers with a still-open
  // invite from before keep being able to accept it. A provider an admin took off the list
  // (enabled = false) is left as it is. Runs one time only (marker row in audit_logs), so later
  // invites never add anyone to an organization's list by themselves.
  await db.execute(sql`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM audit_logs WHERE action = 'migration_allowlist_open_invites') THEN
        INSERT INTO direct_client_org_providers (id, client_org_id, provider_id)
        SELECT DISTINCT md5(a.client_org_id || ':' || i.provider_id), a.client_org_id, i.provider_id
        FROM direct_assignment_invites i
        JOIN direct_assignments a ON a.id = i.assignment_id
        JOIN provider_profiles p ON p.id = i.provider_id
        WHERE a.client_org_id IS NOT NULL AND i.status = 'invited' AND a.status = 'invited'
        ON CONFLICT (client_org_id, provider_id) DO NOTHING;
        INSERT INTO audit_logs (id, actor, actor_role, action, entity_type, entity_id, description)
        VALUES (md5('migration_allowlist_open_invites'), 'system', 'system', 'migration_allowlist_open_invites', 'migration', NULL,
                'Providers with open invites put on their organization''s Direct provider list (one time)');
      END IF;
    END $$;
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS direct_client_org_properties (
      id text PRIMARY KEY,
      client_org_id text NOT NULL REFERENCES direct_client_organizations(id) ON DELETE CASCADE,
      lucha_property_id text NOT NULL REFERENCES lucha_properties(id) ON DELETE CASCADE,
      enabled boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS direct_client_org_properties_unique ON direct_client_org_properties(client_org_id, lucha_property_id)`);
  // Organization-level switch that auto-assigns every synced Hostfully property.
  await db.execute(sql`ALTER TABLE direct_client_organizations ADD COLUMN IF NOT EXISTS auto_enable_hostfully_properties boolean NOT NULL DEFAULT false`);
  await db.execute(sql`
    INSERT INTO direct_client_org_properties (id, client_org_id, lucha_property_id)
    SELECT md5(a.client_org_id || ':' || a.lucha_property_id), a.client_org_id, a.lucha_property_id
    FROM direct_assignments a
    WHERE a.lucha_property_id IS NOT NULL
    GROUP BY a.client_org_id, a.lucha_property_id
    ON CONFLICT (client_org_id, lucha_property_id) DO NOTHING
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS direct_categories (
      id text PRIMARY KEY,
      name text NOT NULL,
      name_es text NOT NULL,
      slug text NOT NULL UNIQUE,
      is_active boolean NOT NULL DEFAULT true,
      sort_order integer NOT NULL DEFAULT 0,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`
    ALTER TABLE direct_assignments
    ADD COLUMN IF NOT EXISTS direct_category_id text REFERENCES direct_categories(id)
  `);

  // Migration: Google OAuth columns on provider_accounts
  // Added alongside the Google login feature.
  try {
    // Check whether google_id column already exists
    const col = await db.execute(sql`
      SELECT column_name FROM information_schema.columns
      WHERE table_name = 'provider_accounts' AND column_name = 'google_id'
      LIMIT 1
    `);
    if ((col.rows ?? []).length === 0) {
      await db.execute(sql`ALTER TABLE provider_accounts ADD COLUMN IF NOT EXISTS has_password boolean NOT NULL DEFAULT true`);
      await db.execute(sql`ALTER TABLE provider_accounts ADD COLUMN IF NOT EXISTS google_id text`);
      await db.execute(sql`ALTER TABLE provider_accounts ALTER COLUMN password_hash DROP NOT NULL`);
      await db.execute(sql`
        CREATE UNIQUE INDEX IF NOT EXISTS provider_accounts_google_id_unique
        ON provider_accounts(google_id) WHERE google_id IS NOT NULL
      `);
      logger.info("Schema migration applied: Google OAuth columns on provider_accounts");
    }
  } catch (err) {
    logger.warn({ err }, "Schema migration check failed (may already be applied)");
  }

  // Migration: Preferred Provider early-access workflow
  // Adds early-access columns, new table, and a unique constraint on invites.
  // This migration does NOT catch errors — a genuine DB failure propagates to
  // runSeed() so the caller knows migrations are incomplete and can skip the job.
  await db.execute(sql`ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS preferred_provider_early_access_minutes integer NOT NULL DEFAULT 30`);
  await db.execute(sql`ALTER TABLE provider_profiles ADD COLUMN IF NOT EXISTS serves_all_aruba boolean NOT NULL DEFAULT false`);
  // Migration: video support for provider work photos
  await db.execute(sql`ALTER TABLE provider_work_photos ADD COLUMN IF NOT EXISTS media_type text NOT NULL DEFAULT 'photo'`);
  await db.execute(sql`ALTER TABLE customer_requests ADD COLUMN IF NOT EXISTS early_access_expires_at timestamptz`);
  await db.execute(sql`ALTER TABLE customer_requests ADD COLUMN IF NOT EXISTS auto_release_paused boolean NOT NULL DEFAULT false`);
  await db.execute(sql`ALTER TABLE customer_requests ADD COLUMN IF NOT EXISTS early_access_released boolean NOT NULL DEFAULT false`);
  await db.execute(sql`ALTER TABLE request_provider_invites ADD COLUMN IF NOT EXISTS is_early_access boolean NOT NULL DEFAULT false`);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS request_opportunity_events (
      id text PRIMARY KEY,
      request_id text NOT NULL REFERENCES customer_requests(id) ON DELETE CASCADE,
      provider_id text REFERENCES provider_profiles(id) ON DELETE SET NULL,
      event_type text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS req_opp_events_request_id_idx ON request_opportunity_events(request_id)`);
  // Deduplicate any pre-existing (request_id, provider_id) pairs before adding the
  // unique index — keeps the most-recently-sent invite, repointing FK-dependent rows first.
  // Step 1: Repoint provider_responses.invite_id from duplicate invites to the retained one
  //         so we don't violate the restrictive FK when deleting duplicates.
  await db.execute(sql`
    WITH retained AS (
      SELECT DISTINCT ON (request_id, provider_id) id AS retained_id, request_id, provider_id
      FROM request_provider_invites
      ORDER BY request_id, provider_id, sent_at DESC NULLS LAST, id DESC
    ),
    duplicates AS (
      SELECT rpi.id AS dup_id, r.retained_id
      FROM request_provider_invites rpi
      JOIN retained r ON r.request_id = rpi.request_id AND r.provider_id = rpi.provider_id
      WHERE rpi.id <> r.retained_id
    )
    UPDATE provider_responses
    SET invite_id = d.retained_id
    FROM duplicates d
    WHERE provider_responses.invite_id = d.dup_id
  `);
  // Step 2: Delete the now-unreferenced duplicate invite rows
  await db.execute(sql`
    DELETE FROM request_provider_invites
    WHERE id NOT IN (
      SELECT DISTINCT ON (request_id, provider_id) id
      FROM request_provider_invites
      ORDER BY request_id, provider_id, sent_at DESC NULLS LAST, id DESC
    )
  `);
  // Unique DB constraint prevents duplicate invites from concurrent invite pathways
  await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS req_prov_invites_unique ON request_provider_invites(request_id, provider_id)`);
  // earlyAccessGrantAttempted: set before any distribution attempt so the background job
  // can durably retry requests whose initial distribution failed before setting an expiry.
  await db.execute(sql`ALTER TABLE customer_requests ADD COLUMN IF NOT EXISTS early_access_grant_attempted boolean NOT NULL DEFAULT false`);

  // Migration: provider interested estimates
  await db.execute(sql`ALTER TABLE provider_responses ADD COLUMN IF NOT EXISTS estimate_min_awg real`);
  await db.execute(sql`ALTER TABLE provider_responses ADD COLUMN IF NOT EXISTS estimate_max_awg real`);
  await db.execute(sql`ALTER TABLE provider_responses ADD COLUMN IF NOT EXISTS estimate_note text`);
  await db.execute(sql`ALTER TABLE provider_responses ADD COLUMN IF NOT EXISTS estimate_inspection_needed boolean NOT NULL DEFAULT false`);

    // Migration: Auto-publish workflow — invitation limits + inspection scheduling
    await db.execute(sql`ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS max_active_invitations integer NOT NULL DEFAULT 6`);
    await db.execute(sql`ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS target_valid_options integer NOT NULL DEFAULT 3`);
    await db.execute(sql`ALTER TABLE customer_requests ADD COLUMN IF NOT EXISTS inspection_scheduled_at timestamptz`);
    await db.execute(sql`ALTER TABLE customer_requests ADD COLUMN IF NOT EXISTS inspection_provider_id text REFERENCES provider_profiles(id) ON DELETE SET NULL`);
    await db.execute(sql`ALTER TABLE customer_requests ADD COLUMN IF NOT EXISTS matching_paused_for_inspection boolean NOT NULL DEFAULT false`);

  // Migration: Job origin records and contact-reveal timestamps
  await db.execute(sql`ALTER TABLE jobs ADD COLUMN IF NOT EXISTS contact_revealed_at timestamptz`);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS job_origin_records (
      id text PRIMARY KEY,
      request_id text NOT NULL REFERENCES customer_requests(id),
      request_number text NOT NULL,
      customer_reference text NOT NULL,
      provider_id text NOT NULL REFERENCES provider_profiles(id),
      invitation_date timestamptz,
      response_date timestamptz,
      response_type text NOT NULL,
      customer_selection_date timestamptz NOT NULL,
      contact_revealed_at timestamptz NOT NULL,
      quoted_price real,
      final_price real,
      completion_status text,
      cancellation_status boolean NOT NULL DEFAULT false,
      job_id text,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS job_origin_records_request_id_idx ON job_origin_records(request_id)`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS job_origin_records_provider_id_idx ON job_origin_records(provider_id)`);

  // Migration: Provider agreement acceptance records
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS provider_agreements (
      id text PRIMARY KEY,
      provider_id text NOT NULL REFERENCES provider_profiles(id),
      agreement_version text NOT NULL,
      language text NOT NULL DEFAULT 'en',
      ip_address text,
      accepted_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS provider_agreements_provider_id_idx ON provider_agreements(provider_id)`);

  // Migration: Completion flow & anti-bypass columns on jobs
  await db.execute(sql`ALTER TABLE jobs ADD COLUMN IF NOT EXISTS completion_pending_at timestamptz`);
  await db.execute(sql`ALTER TABLE jobs ADD COLUMN IF NOT EXISTS confirmation_reminder_sent_at timestamptz`);
  await db.execute(sql`ALTER TABLE jobs ADD COLUMN IF NOT EXISTS anti_bypass_token text`);
  await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS jobs_anti_bypass_token_unique ON jobs(anti_bypass_token) WHERE anti_bypass_token IS NOT NULL`);
  await db.execute(sql`ALTER TABLE jobs ADD COLUMN IF NOT EXISTS anti_bypass_sent_at timestamptz`);
  await db.execute(sql`ALTER TABLE jobs ADD COLUMN IF NOT EXISTS anti_bypass_reminder_sent_at timestamptz`);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS anti_bypass_responses (
      id text PRIMARY KEY,
      job_id text NOT NULL REFERENCES jobs(id),
      response text,
      responded_at timestamptz,
      sent_at timestamptz NOT NULL,
      reminder_sent_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS anti_bypass_responses_job_id_unique ON anti_bypass_responses(job_id)`);

  // Migration: Task #77 — idempotent notification tracking + grouped option notifications
  await db.execute(sql`ALTER TABLE customer_requests ADD COLUMN IF NOT EXISTS first_quote_notified_at timestamptz`);
  await db.execute(sql`ALTER TABLE customer_requests ADD COLUMN IF NOT EXISTS first_inspection_notified_at timestamptz`);
  await db.execute(sql`ALTER TABLE customer_requests ADD COLUMN IF NOT EXISTS last_option_notified_at timestamptz`);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS circumvention_flags (
      id text PRIMARY KEY,
      job_id text NOT NULL REFERENCES jobs(id),
      flag_type text NOT NULL,
      flag_source text NOT NULL DEFAULT 'anti_bypass_response',
      notes text,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS circumvention_flags_job_id_idx ON circumvention_flags(job_id)`);

  // Migration: Inspection completion workflow
  await db.execute(sql`ALTER TABLE jobs ADD COLUMN IF NOT EXISTS inspection_completed_at timestamptz`);
  await db.execute(sql`ALTER TABLE jobs ADD COLUMN IF NOT EXISTS inspection_outcome text`);

  // Migration: In-app notifications
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS notifications (
      id text PRIMARY KEY,
      recipient_type text NOT NULL,
      recipient_id text,
      event_key text NOT NULL UNIQUE,
      title text NOT NULL,
      body text NOT NULL,
      link_path text,
      is_read boolean NOT NULL DEFAULT false,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS notifications_recipient_idx ON notifications(recipient_type, recipient_id)`);

  // Migration: Push subscriptions
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id text PRIMARY KEY,
      recipient_type text NOT NULL,
      recipient_id text,
      endpoint text NOT NULL UNIQUE,
      p256dh text NOT NULL,
      auth text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);

  // Migration: Customer push subscriptions
  // Separate table so each device can subscribe to multiple requests (one row per endpoint+request pair).
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS customer_push_subscriptions (
      id text PRIMARY KEY,
      request_id text NOT NULL REFERENCES customer_requests(id) ON DELETE CASCADE,
      status_token text NOT NULL,
      endpoint text NOT NULL,
      p256dh text NOT NULL,
      auth text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS cps_endpoint_request_id_idx
    ON customer_push_subscriptions(endpoint, request_id)
  `);
  // Migration: add active / deactivated_at columns for subscription lifecycle tracking
  await db.execute(sql`
    ALTER TABLE customer_push_subscriptions
    ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true
  `);
  await db.execute(sql`
    ALTER TABLE customer_push_subscriptions
    ADD COLUMN IF NOT EXISTS deactivated_at timestamptz
  `);

  // Migration: Hasi Direct — client orgs, assignments, invites, audit + provider approval flag
  await db.execute(sql`ALTER TABLE provider_profiles ADD COLUMN IF NOT EXISTS has_direct_approved boolean NOT NULL DEFAULT false`);
  await db.execute(sql`ALTER TABLE provider_profiles ADD COLUMN IF NOT EXISTS is_hidden_from_directory boolean NOT NULL DEFAULT false`);
  // Migration: screening answers from the provider application (JSON text, admin review only)
  await db.execute(sql`ALTER TABLE provider_profiles ADD COLUMN IF NOT EXISTS application_answers text`);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS direct_client_organizations (
      id text PRIMARY KEY,
      name text NOT NULL,
      finance_email text NOT NULL,
      general_contact_email text,
      contact_phone text,
      billing_address text,
      default_currency text NOT NULL DEFAULT 'AWG',
      preferred_invoice_language text NOT NULL DEFAULT 'en',
      invoice_cutoff_day integer NOT NULL DEFAULT 25,
      invoice_schedule text NOT NULL DEFAULT 'monthly',
      payment_processing_notes text,
      invoice_requirements text,
      admin_notes text,
      is_active boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS direct_assignment_sequence (
      id text PRIMARY KEY DEFAULT 'singleton',
      last_number integer NOT NULL DEFAULT 0
    )
  `);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS direct_assignments (
      id text PRIMARY KEY,
      assignment_number text NOT NULL UNIQUE,
      client_org_id text NOT NULL REFERENCES direct_client_organizations(id),
      assignment_type text NOT NULL DEFAULT 'direct',
      status text NOT NULL DEFAULT 'draft',
      property_name text NOT NULL,
      title text NOT NULL,
      description text NOT NULL,
      category_id text,
      area_id text,
      priority text,
      labour_price real,
      requested_completion_date text,
       due_date_reminder_sent_at timestamptz,
       due_date_reminder_claimed_at timestamptz,
       due_date_reminder_generation integer NOT NULL DEFAULT 0,
      appointment_datetime text,
      access_instructions text,
      admin_notes text,
      media_json text NOT NULL DEFAULT '[]',
      assigned_provider_id text REFERENCES provider_profiles(id),
      created_by text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS direct_assignment_invites (
      id text PRIMARY KEY,
      assignment_id text NOT NULL REFERENCES direct_assignments(id),
      provider_id text NOT NULL REFERENCES provider_profiles(id),
      status text NOT NULL DEFAULT 'invited',
      invited_at timestamptz NOT NULL DEFAULT now(),
      responded_at timestamptz,
      notes text,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS dai_assignment_id_idx ON direct_assignment_invites(assignment_id)`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS dai_provider_id_idx ON direct_assignment_invites(provider_id)`);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS direct_assignment_audit (
      id text PRIMARY KEY,
      assignment_id text NOT NULL REFERENCES direct_assignments(id),
      actor text NOT NULL,
      actor_role text NOT NULL DEFAULT 'admin',
      action text NOT NULL,
      description text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS daa_assignment_id_idx ON direct_assignment_audit(assignment_id)`);

  // Migration: Hasi Direct — job workflow columns (Task #106)
  await db.execute(sql`ALTER TABLE direct_assignments ADD COLUMN IF NOT EXISTS progress_notes_json text NOT NULL DEFAULT '[]'`);
  // One reminder is sent to an accepted provider as the Direct assignment due date
  // approaches. Changing the due date clears this field and enables a fresh reminder.
  await db.execute(sql`ALTER TABLE direct_assignments ADD COLUMN IF NOT EXISTS due_date_reminder_sent_at timestamptz`);
  await db.execute(sql`ALTER TABLE direct_assignments ADD COLUMN IF NOT EXISTS due_date_reminder_claimed_at timestamptz`);
  await db.execute(sql`ALTER TABLE direct_assignments ADD COLUMN IF NOT EXISTS due_date_reminder_generation integer NOT NULL DEFAULT 0`);
  await db.execute(sql`ALTER TABLE direct_assignments ADD COLUMN IF NOT EXISTS completion_final_amount real`);
  await db.execute(sql`ALTER TABLE direct_assignments ADD COLUMN IF NOT EXISTS completion_date text`);
  await db.execute(sql`ALTER TABLE direct_assignments ADD COLUMN IF NOT EXISTS completion_description text`);
  await db.execute(sql`ALTER TABLE direct_assignments ADD COLUMN IF NOT EXISTS completion_images_json text NOT NULL DEFAULT '[]'`);
  await db.execute(sql`ALTER TABLE direct_assignments ADD COLUMN IF NOT EXISTS completion_breakdown_json text NOT NULL DEFAULT '[]'`);
  await db.execute(sql`ALTER TABLE direct_assignments ADD COLUMN IF NOT EXISTS completion_submitted_at timestamptz`);
  await db.execute(sql`ALTER TABLE direct_assignments ADD COLUMN IF NOT EXISTS changes_requested_notes text`);
  await db.execute(sql`ALTER TABLE direct_assignments ADD COLUMN IF NOT EXISTS changes_requested_at timestamptz`);
  await db.execute(sql`ALTER TABLE direct_assignments ADD COLUMN IF NOT EXISTS rejection_notes text`);
  await db.execute(sql`ALTER TABLE direct_assignments ADD COLUMN IF NOT EXISTS rejection_at timestamptz`);
  await db.execute(sql`ALTER TABLE direct_assignments ADD COLUMN IF NOT EXISTS admin_approved_amount real`);
  await db.execute(sql`ALTER TABLE direct_assignments ADD COLUMN IF NOT EXISTS admin_approved_amount_reason text`);
  await db.execute(sql`ALTER TABLE direct_assignments ADD COLUMN IF NOT EXISTS admin_approved_at timestamptz`);
  await db.execute(sql`ALTER TABLE direct_assignments ADD COLUMN IF NOT EXISTS admin_approved_by text`);

  // Migration: Hasi Direct — invoice template settings & Hasi fee calculation (Task #107)
  await db.execute(sql`ALTER TABLE provider_fee_entries ADD COLUMN IF NOT EXISTS direct_assignment_id text`);
  // Migration: shared Provider Fee Settlement system. New columns are additive so
  // existing Public fee history remains readable and billable.
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS provider_fee_rules (
      id text PRIMARY KEY,
      provider_id text NOT NULL REFERENCES provider_profiles(id),
      client_org_id text REFERENCES direct_client_organizations(id) ON DELETE CASCADE,
      category_id text REFERENCES service_categories(id) ON DELETE CASCADE,
      name text NOT NULL,
      percentage real NOT NULL,
      fee_basis text NOT NULL DEFAULT 'labor_only',
      effective_from text,
      effective_to text,
      is_active boolean NOT NULL DEFAULT true,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS provider_fee_rules_match_idx ON provider_fee_rules(provider_id, client_org_id, category_id, is_active)`);
  await db.execute(sql`ALTER TABLE provider_fee_entries ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'hasi_public'`);
  await db.execute(sql`ALTER TABLE provider_fee_entries ADD COLUMN IF NOT EXISTS client_org_id text`);
  await db.execute(sql`ALTER TABLE provider_fee_entries ADD COLUMN IF NOT EXISTS category_id text`);
  await db.execute(sql`ALTER TABLE provider_fee_entries ADD COLUMN IF NOT EXISTS property_name text`);
  await db.execute(sql`ALTER TABLE provider_fee_entries ADD COLUMN IF NOT EXISTS job_number text`);
  await db.execute(sql`ALTER TABLE provider_fee_entries ADD COLUMN IF NOT EXISTS labour_amount real`);
  await db.execute(sql`ALTER TABLE provider_fee_entries ADD COLUMN IF NOT EXISTS materials_amount real`);
  await db.execute(sql`ALTER TABLE provider_fee_entries ADD COLUMN IF NOT EXISTS fee_rate real`);
  await db.execute(sql`ALTER TABLE provider_fee_entries ADD COLUMN IF NOT EXISTS fee_basis text`);
  await db.execute(sql`ALTER TABLE provider_fee_entries ADD COLUMN IF NOT EXISTS fee_rule_id text`);
  await db.execute(sql`ALTER TABLE monthly_statements ADD COLUMN IF NOT EXISTS pdf_storage_key text`);
  await db.execute(sql`ALTER TABLE monthly_statements ADD COLUMN IF NOT EXISTS payment_url text`);
  await db.execute(sql`ALTER TABLE monthly_statements ADD COLUMN IF NOT EXISTS payment_requested_at timestamptz`);
  await db.execute(sql`ALTER TABLE monthly_statements ADD COLUMN IF NOT EXISTS payment_sent_at timestamptz`);
  await db.execute(sql`ALTER TABLE monthly_statements ADD COLUMN IF NOT EXISTS payment_reference text`);
  await db.execute(sql`ALTER TABLE monthly_statements ADD COLUMN IF NOT EXISTS paid_date text`);
  await db.execute(sql`ALTER TABLE monthly_statements ADD COLUMN IF NOT EXISTS paid_note text`);
  await db.execute(sql`ALTER TABLE statement_items ADD COLUMN IF NOT EXISTS provider_fee_entry_id text`);
  await db.execute(sql`ALTER TABLE statement_items ADD COLUMN IF NOT EXISTS direct_assignment_id text`);
  await db.execute(sql`ALTER TABLE statement_items ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'hasi_public'`);
  await db.execute(sql`ALTER TABLE statement_items ADD COLUMN IF NOT EXISTS property_name text`);
  await db.execute(sql`ALTER TABLE statement_items ADD COLUMN IF NOT EXISTS service_date text`);
  await db.execute(sql`ALTER TABLE statement_items ADD COLUMN IF NOT EXISTS labour_amount real`);
  await db.execute(sql`ALTER TABLE statement_items ADD COLUMN IF NOT EXISTS materials_amount real`);
  await db.execute(sql`ALTER TABLE statement_items ADD COLUMN IF NOT EXISTS fee_rate real`);
  await db.execute(sql`ALTER TABLE statement_items ADD COLUMN IF NOT EXISTS fee_basis text`);
  await db.execute(sql`ALTER TABLE statement_items ADD COLUMN IF NOT EXISTS fee_rule_id text`);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS statement_share_tokens (
      id text PRIMARY KEY,
      statement_id text NOT NULL UNIQUE REFERENCES monthly_statements(id) ON DELETE CASCADE,
      token_hash text NOT NULL UNIQUE,
      created_at timestamptz NOT NULL DEFAULT now(),
      revoked_at timestamptz
    )
  `);
  await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS statement_share_tokens_hash_idx ON statement_share_tokens(token_hash)`);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS provider_invoice_templates (
      id text PRIMARY KEY,
      provider_id text NOT NULL UNIQUE REFERENCES provider_profiles(id),
      legal_name text,
      kvk_number text,
      persoonsnummer text,
      invoice_email text,
      invoice_phone text,
      account_holder_name text,
      bank_name text,
      bank_account_number text,
      default_currency text NOT NULL DEFAULT 'AWG',
      logo_url text,
      business_address text,
      tax_number text,
      tax_applicable boolean NOT NULL DEFAULT false,
      tax_percentage real,
      tax_description text,
      invoice_prefix text NOT NULL DEFAULT 'INV',
      starting_invoice_number integer NOT NULL DEFAULT 1,
      payment_instructions text,
      invoice_notes text,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);

  // Migration: Invoice accent color
  await db.execute(sql`ALTER TABLE provider_invoice_templates ADD COLUMN IF NOT EXISTS invoice_color text DEFAULT '#1a56db'`);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS direct_eligible_jobs (
      id text PRIMARY KEY,
      assignment_id text NOT NULL UNIQUE REFERENCES direct_assignments(id),
      provider_id text NOT NULL REFERENCES provider_profiles(id),
      client_org_id text NOT NULL REFERENCES direct_client_organizations(id),
      approved_amount real NOT NULL,
      billing_period text NOT NULL,
      eligible_at timestamptz NOT NULL DEFAULT now(),
      invoiced_at timestamptz,
      invoice_id text,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);

  logger.info("Schema migration applied: Hasi Direct tables + provider approval flag");

  // Migration: Customer accounts + properties
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS customer_accounts (
      id text PRIMARY KEY,
      email text NOT NULL UNIQUE,
      password_hash text,
      has_password boolean NOT NULL DEFAULT true,
      google_id text,
      name text NOT NULL,
      phone text,
      preferred_language text NOT NULL DEFAULT 'en',
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS customer_accounts_google_id_unique
    ON customer_accounts(google_id) WHERE google_id IS NOT NULL
  `);
  // Accounts by WhatsApp number: most customers only use WhatsApp, so an account can exist
  // without an email and carry a number that was proven by a message from it. Additive only.
  await db.execute(sql`ALTER TABLE customer_accounts ALTER COLUMN email DROP NOT NULL`);
  await db.execute(sql`ALTER TABLE customer_accounts ADD COLUMN IF NOT EXISTS whatsapp_id text`);
  await db.execute(sql`ALTER TABLE customer_accounts ADD COLUMN IF NOT EXISTS whatsapp_verified_at timestamptz`);
  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS customer_accounts_whatsapp_id_unique
    ON customer_accounts(whatsapp_id) WHERE whatsapp_id IS NOT NULL
  `);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS customer_properties (
      id text PRIMARY KEY,
      customer_id text NOT NULL REFERENCES customer_accounts(id) ON DELETE CASCADE,
      label text NOT NULL,
      address_line text,
      area_id text,
      type text NOT NULL DEFAULT 'home',
      notes text,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS customer_properties_customer_id_idx ON customer_properties(customer_id)`);
  await db.execute(sql`ALTER TABLE customer_requests ADD COLUMN IF NOT EXISTS customer_id text REFERENCES customer_accounts(id) ON DELETE SET NULL`);
  await db.execute(sql`ALTER TABLE customer_requests ADD COLUMN IF NOT EXISTS property_id text REFERENCES customer_properties(id) ON DELETE SET NULL`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS customer_requests_customer_id_idx ON customer_requests(customer_id) WHERE customer_id IS NOT NULL`);

  // Migration: provider profileSlug + preferredProviderId on customer_requests
  await db.execute(sql`ALTER TABLE provider_profiles ADD COLUMN IF NOT EXISTS profile_slug text`);
  await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS provider_profiles_profile_slug_idx ON provider_profiles(profile_slug) WHERE profile_slug IS NOT NULL`);
  await db.execute(sql`ALTER TABLE customer_requests ADD COLUMN IF NOT EXISTS preferred_provider_id text`);

  // Backfill slugs for providers that don't have one yet
  function toSlug(name: string): string {
    return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').replace(/-+/g, '-') || 'provider';
  }
  const providersWithoutSlug = await db.select({ id: providerProfilesTable.id, displayName: providerProfilesTable.displayName })
    .from(providerProfilesTable)
    .where(isNull(providerProfilesTable.profileSlug));
  for (const p of providersWithoutSlug) {
    const base = toSlug(p.displayName);
    let slug = base;
    let n = 2;
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const [existing] = await db.select({ id: providerProfilesTable.id })
        .from(providerProfilesTable).where(eq(providerProfilesTable.profileSlug, slug)).limit(1);
      if (!existing) break;
      slug = `${base}-${n++}`;
    }
    await db.update(providerProfilesTable).set({ profileSlug: slug }).where(eq(providerProfilesTable.id, p.id));
  }
  if (providersWithoutSlug.length > 0) {
    logger.info(`Backfilled profileSlug for ${providersWithoutSlug.length} provider(s)`);
  }

  // Migration: Chat tables — job-specific live messaging
  // Supports both Marketplace (request_id → customer_requests) and
  // Hasi Direct (direct_assignment_id → direct_assignments) job types.
  //
  // Fresh install: creates the table with the dual-FK schema.
  // Upgrade path: if a prior boot created job_conversations with a single
  //   `job_id NOT NULL` column, the ALTER TABLE statements below add the new
  //   columns, backfill marketplace rows, and add the CHECK constraint.
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS job_conversations (
      id text PRIMARY KEY,
      job_type text NOT NULL DEFAULT 'marketplace',
      request_id text REFERENCES customer_requests(id) ON DELETE CASCADE,
      direct_assignment_id text REFERENCES direct_assignments(id) ON DELETE CASCADE,
      provider_id text,
      conversation_type text NOT NULL DEFAULT 'marketplace',
      conversation_status text NOT NULL DEFAULT 'active',
      created_at timestamptz NOT NULL DEFAULT now(),
      closed_at timestamptz,
      read_only_at timestamptz
    )
  `);
  // Upgrade path: add columns introduced by the dual-FK redesign (no-op if they
  // already exist, either from a fresh install above or a prior upgrade run).
  await db.execute(sql`ALTER TABLE job_conversations ADD COLUMN IF NOT EXISTS job_type text NOT NULL DEFAULT 'marketplace'`);
  await db.execute(sql`ALTER TABLE job_conversations ADD COLUMN IF NOT EXISTS request_id text REFERENCES customer_requests(id) ON DELETE CASCADE`);
  await db.execute(sql`ALTER TABLE job_conversations ADD COLUMN IF NOT EXISTS direct_assignment_id text REFERENCES direct_assignments(id) ON DELETE CASCADE`);
  await db.execute(sql`ALTER TABLE job_conversations ADD COLUMN IF NOT EXISTS provider_id text`);
  await db.execute(sql`ALTER TABLE job_conversations ADD COLUMN IF NOT EXISTS read_only_at timestamptz`);
  // Backfill: if rows exist from the old single-FK schema (job_id column), copy
  // job_id → request_id and mark them as marketplace type.
  await db.execute(sql`
    DO $$ BEGIN
      IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'job_conversations' AND column_name = 'job_id'
      ) THEN
        UPDATE job_conversations
        SET request_id = job_id, job_type = 'marketplace'
        WHERE request_id IS NULL AND job_id IS NOT NULL;
        -- Drop the old job_id column now that request_id is populated
        ALTER TABLE job_conversations DROP COLUMN IF EXISTS job_id;
      END IF;
    END $$
  `);
  // XOR CHECK constraint: ensures exactly one job reference is set and matches job_type
  await db.execute(sql`
    DO $$ BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.table_constraints
        WHERE table_name = 'job_conversations'
          AND constraint_name = 'job_conversations_job_type_xor_chk'
      ) THEN
        ALTER TABLE job_conversations ADD CONSTRAINT job_conversations_job_type_xor_chk
          CHECK (
            (job_type = 'marketplace' AND request_id IS NOT NULL AND direct_assignment_id IS NULL)
            OR (job_type = 'direct' AND direct_assignment_id IS NOT NULL AND request_id IS NULL)
          );
      END IF;
    END $$
  `);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS job_conversations_request_id_idx ON job_conversations(request_id)`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS job_conversations_direct_assignment_id_idx ON job_conversations(direct_assignment_id)`);
  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS job_conversations_active_request_provider_idx
    ON job_conversations(request_id, provider_id)
    WHERE request_id IS NOT NULL AND provider_id IS NOT NULL AND conversation_status <> 'cancelled'
  `);
  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS job_conversations_active_direct_assignment_idx
    ON job_conversations(direct_assignment_id)
    WHERE direct_assignment_id IS NOT NULL AND conversation_status <> 'cancelled'
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS job_conversation_participants (
      id text PRIMARY KEY,
      conversation_id text NOT NULL REFERENCES job_conversations(id) ON DELETE CASCADE,
      participant_type text NOT NULL,
      user_id text,
      guest_access_id text REFERENCES secure_tokens(id) ON DELETE SET NULL,
      organization_id text,
      joined_at timestamptz NOT NULL DEFAULT now(),
      removed_at timestamptz,
      last_read_message_id text,
      last_read_at timestamptz,
      unread_count integer NOT NULL DEFAULT 0
    )
  `);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS jcp_conversation_id_user_id_idx ON job_conversation_participants(conversation_id, user_id)`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS jcp_conversation_id_guest_access_id_idx ON job_conversation_participants(conversation_id, guest_access_id)`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS jcp_organization_id_idx ON job_conversation_participants(organization_id)`);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS job_messages (
      id text PRIMARY KEY,
      conversation_id text NOT NULL REFERENCES job_conversations(id) ON DELETE CASCADE,
      sender_type text NOT NULL,
      sender_user_id text,
      sender_guest_access_id text,
      client_message_id text,
      message_type text NOT NULL DEFAULT 'text',
      body text,
      edited_at timestamptz,
      removed_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS job_messages_conversation_id_created_at_idx ON job_messages(conversation_id, created_at)`);
  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS job_messages_conversation_client_message_id_idx
    ON job_messages(conversation_id, client_message_id)
    WHERE client_message_id IS NOT NULL
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS job_message_attachments (
      id text PRIMARY KEY,
      message_id text NOT NULL REFERENCES job_messages(id) ON DELETE CASCADE,
      storage_key text NOT NULL,
      media_type text NOT NULL,
      original_file_name text,
      safe_file_name text,
      file_size integer,
      width integer,
      height integer,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS job_message_reports (
      id text PRIMARY KEY,
      message_id text NOT NULL REFERENCES job_messages(id) ON DELETE CASCADE,
      reported_by_user_id text,
      reported_by_guest_access_id text,
      reason text NOT NULL,
      explanation text,
      status text NOT NULL DEFAULT 'pending',
      reviewed_by text,
      reviewed_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS job_message_reports_message_id_idx ON job_message_reports(message_id)`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS job_message_reports_status_idx ON job_message_reports(status)`);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS job_chat_admin_access (
      id text PRIMARY KEY,
      conversation_id text NOT NULL REFERENCES job_conversations(id) ON DELETE CASCADE,
      administrator_id text NOT NULL,
      access_reason text NOT NULL,
      sent_message boolean NOT NULL DEFAULT false,
      accessed_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS job_chat_admin_access_conversation_id_idx ON job_chat_admin_access(conversation_id)`);

  logger.info("Schema migration applied: Chat tables (job_conversations, participants, messages, attachments, reports, admin_access)");

  // Migration: Chat notification fallback — last_fallback_email_at + unread_since on participants
  await db.execute(sql`
    ALTER TABLE job_conversation_participants
    ADD COLUMN IF NOT EXISTS last_fallback_email_at timestamptz
  `);
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS jcp_last_fallback_email_at_idx
    ON job_conversation_participants(last_fallback_email_at)
    WHERE last_fallback_email_at IS NOT NULL
  `);
  // unread_since: set when unread_count goes 0→1, cleared on read.
  // Gives the fallback job an accurate "since when is this unread" timestamp.
  await db.execute(sql`
    ALTER TABLE job_conversation_participants
    ADD COLUMN IF NOT EXISTS unread_since timestamptz
  `);

  // Migration: Lucha property directory
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS lucha_properties (
      id text PRIMARY KEY,
      name text NOT NULL,
      address text NOT NULL,
      map_link text,
      access_instructions text,
      notes text,
      is_active boolean NOT NULL DEFAULT true,
      created_by text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS lucha_properties_is_active_idx ON lucha_properties(is_active)`);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS lucha_property_credentials (
      id text PRIMARY KEY,
      property_id text NOT NULL UNIQUE REFERENCES lucha_properties(id),
      smart_lock_code text,
      keybox_code text,
      alarm_code text,
      sensitive_notes text,
      updated_by text NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  // Add luchaPropertyId FK to direct_assignments (nullable)
  await db.execute(sql`ALTER TABLE direct_assignments ADD COLUMN IF NOT EXISTS lucha_property_id text REFERENCES lucha_properties(id)`);
  logger.info("Schema migration applied: Lucha property directory tables");

  // Migration: Property access grants + views (secure chat-based credential sharing)
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS job_property_access_grants (
      id text PRIMARY KEY,
      conversation_id text NOT NULL REFERENCES job_conversations(id) ON DELETE CASCADE,
      message_id text NOT NULL REFERENCES job_messages(id) ON DELETE CASCADE,
      job_id text NOT NULL,
      property_id text NOT NULL REFERENCES lucha_properties(id),
      shared_by_admin_id text NOT NULL,
      assigned_provider_id text NOT NULL,
      expires_at timestamptz NOT NULL,
      revoked_at timestamptz,
      revoked_by_admin_id text,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS jpag_job_id_idx ON job_property_access_grants(job_id)`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS jpag_property_id_idx ON job_property_access_grants(property_id)`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS jpag_conversation_id_idx ON job_property_access_grants(conversation_id)`);

  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS job_property_access_views (
      id text PRIMARY KEY,
      grant_id text NOT NULL REFERENCES job_property_access_grants(id) ON DELETE CASCADE,
      viewed_by_provider_id text NOT NULL,
      viewed_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS jpav_grant_id_idx ON job_property_access_views(grant_id)`);
  logger.info("Schema migration applied: job_property_access_grants and job_property_access_views");

  // Migration: Org user accounts — Property Operations portal login
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS org_accounts (
      id text PRIMARY KEY,
      org_id text NOT NULL REFERENCES direct_client_organizations(id),
      email text NOT NULL UNIQUE,
      password_hash text,
      has_password boolean NOT NULL DEFAULT false,
      name text NOT NULL,
      phone text,
      role text NOT NULL DEFAULT 'agent',
      is_active boolean NOT NULL DEFAULT true,
      reset_token text,
      reset_token_expires_at timestamptz,
      invited_by text,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS org_accounts_org_id_idx ON org_accounts(org_id)`);
  logger.info("Schema migration applied: org_accounts table");

  // ─── Unique partial index for active chat participants ──────────────────────
  // Prevents duplicate participant rows for (conversation, type, user) where not removed.
  // This makes the onConflictDoNothing() in chatService.ts truly idempotent under concurrency.
  // The partial WHERE (removed_at IS NULL) allows re-adding a previously removed participant.
  // A database built from an older schema file can have a plain (non-unique) index under this
  // name, so CREATE ... IF NOT EXISTS below would keep it and duplicates get in (the same job
  // twice in Messages). Only then: remove the duplicates and drop it, so the unique one is made.
  // Production already has the unique index, so nothing happens there.
  await db.execute(sql`
    DO $$
    BEGIN
      IF EXISTS (
        SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
        WHERE c.relname = 'jcp_active_participant_unique_idx' AND NOT i.indisunique
      ) THEN
        DELETE FROM job_conversation_participants WHERE id IN (
          SELECT id FROM (
            SELECT id, ROW_NUMBER() OVER (PARTITION BY conversation_id, participant_type, user_id ORDER BY joined_at ASC) AS rn
            FROM job_conversation_participants WHERE removed_at IS NULL AND user_id IS NOT NULL
          ) ranked WHERE rn > 1
        );
        DROP INDEX jcp_active_participant_unique_idx;
      END IF;
    END $$;
  `);
  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS jcp_active_participant_unique_idx
    ON job_conversation_participants(conversation_id, participant_type, user_id)
    WHERE removed_at IS NULL AND user_id IS NOT NULL
  `);
  logger.info("Schema migration applied: jcp_active_participant_unique_idx (idempotent participant dedup)");

  // Remove any pre-existing duplicate active participant rows (keep the oldest by joined_at)
  await db.execute(sql`
    DELETE FROM job_conversation_participants
    WHERE id IN (
      SELECT id FROM (
        SELECT id,
               ROW_NUMBER() OVER (
                 PARTITION BY conversation_id, participant_type, user_id
                 ORDER BY joined_at ASC
               ) AS rn
        FROM job_conversation_participants
        WHERE removed_at IS NULL AND user_id IS NOT NULL
      ) ranked
      WHERE rn > 1
    )
  `);

  // Migration: Video proof tokens — stable public-facing proof page tokens per direct assignment
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS direct_proof_tokens (
      id text PRIMARY KEY,
      assignment_id text NOT NULL UNIQUE REFERENCES direct_assignments(id) ON DELETE CASCADE,
      token text NOT NULL UNIQUE,
      revoked_at timestamptz,
      revoked_by text,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS direct_proof_tokens_token_idx ON direct_proof_tokens(token)`);
  logger.info("Schema migration applied: direct_proof_tokens table");

  // Migration: stable public token for the combined proof page of a finalized invoice.
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS direct_invoice_proof_tokens (
      id text PRIMARY KEY,
      invoice_id text NOT NULL UNIQUE REFERENCES direct_invoices(id) ON DELETE CASCADE,
      token text NOT NULL UNIQUE,
      revoked_at timestamptz,
      revoked_by text,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS direct_invoice_proof_tokens_token_idx ON direct_invoice_proof_tokens(token)`);
  logger.info("Schema migration applied: direct_invoice_proof_tokens table");

  // Migration: private proof-link verification for Lucha-linked assignments.
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS lucha_proof_challenges (
      id text PRIMARY KEY,
      email text NOT NULL,
      code_hash text NOT NULL,
      request_ip_hash text NOT NULL,
      expires_at timestamptz NOT NULL,
      consumed_at timestamptz,
      attempt_count integer NOT NULL DEFAULT 0,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS lucha_proof_sessions (
      id text PRIMARY KEY,
      token_hash text NOT NULL UNIQUE,
      email text NOT NULL,
      expires_at timestamptz NOT NULL,
      revoked_at timestamptz,
      revoked_by text,
      last_used_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS lucha_proof_challenges_email_created_idx ON lucha_proof_challenges(email, created_at DESC)`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS lucha_proof_challenges_ip_created_idx ON lucha_proof_challenges(request_ip_hash, created_at DESC)`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS lucha_proof_sessions_token_idx ON lucha_proof_sessions(token_hash)`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS lucha_proof_sessions_email_idx ON lucha_proof_sessions(email)`);

  // Backfill: create proof tokens for invoiced assignments that don't have one yet
  // (these were invoiced before the proof token feature was introduced)
  const invoicedWithoutToken = await db.execute<{ id: string }>(sql`
    SELECT da.id
    FROM direct_assignments da
    LEFT JOIN direct_proof_tokens dpt ON dpt.assignment_id = da.id
    WHERE da.status = 'invoiced'
      AND dpt.id IS NULL
  `);
  if (invoicedWithoutToken.rows.length > 0) {
    for (const row of invoicedWithoutToken.rows) {
      const newToken = randomBytes(32).toString("hex");
      const newId = randomBytes(8).toString("hex");
      await db.execute(sql`
        INSERT INTO direct_proof_tokens (id, assignment_id, token, created_at)
        VALUES (${newId}, ${row.id}, ${newToken}, NOW())
        ON CONFLICT (assignment_id) DO NOTHING
      `);
    }
    logger.info(`Backfill: created proof tokens for ${invoicedWithoutToken.rows.length} invoiced assignment(s)`);
  }

  // Bind authenticated portal uploads to their issuer and purpose. Legacy public
  // request uploads remain nullable and are consumed by their existing flows.
  await db.execute(sql`
    ALTER TABLE media_upload_tokens
      ADD COLUMN IF NOT EXISTS issuer_type text,
      ADD COLUMN IF NOT EXISTS issuer_id text,
      ADD COLUMN IF NOT EXISTS purpose text
  `);
  logger.info("Schema migration applied: upload token issuer and purpose binding");

  // Migration: Hostfully operational context. Hostfully records are additive
  // snapshots; no existing Lucha property or assignment is recreated/removed.
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS hostfully_integration (
      id text PRIMARY KEY DEFAULT 'singleton',
      agency_uid text,
      api_base_url text NOT NULL DEFAULT 'https://sandbox-api.hostfully.com',
      sync_status text NOT NULL DEFAULT 'not_configured',
      last_sync_started_at timestamptz,
      last_sync_completed_at timestamptz,
      last_successful_sync_at timestamptz,
      last_sync_error text,
      last_sync_error_code text,
      review_sync_status text NOT NULL DEFAULT 'not_synced',
      last_review_sync_at timestamptz,
      last_review_sync_error text,
      last_webhook_at timestamptz,
      webhook_status text NOT NULL DEFAULT 'not_configured',
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`
    ALTER TABLE hostfully_integration
      ADD COLUMN IF NOT EXISTS review_sync_status text NOT NULL DEFAULT 'not_synced',
      ADD COLUMN IF NOT EXISTS last_review_sync_at timestamptz,
      ADD COLUMN IF NOT EXISTS last_review_sync_error text
  `);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS hostfully_properties (
      id text PRIMARY KEY,
      property_uid text NOT NULL UNIQUE,
      name text NOT NULL,
      address text,
      city text,
      country text,
      timezone text NOT NULL DEFAULT 'America/Aruba',
      is_active boolean NOT NULL DEFAULT true,
      raw_json jsonb NOT NULL DEFAULT '{}'::jsonb,
      first_seen_at timestamptz NOT NULL DEFAULT now(),
      last_seen_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS hostfully_reservations (
      id text PRIMARY KEY,
      reservation_uid text NOT NULL UNIQUE,
      property_uid text NOT NULL,
      status text NOT NULL DEFAULT 'unknown',
      arrival_at timestamptz,
      departure_at timestamptz,
      arrival_date text,
      departure_date text,
      is_blocked boolean NOT NULL DEFAULT false,
      guest_count integer,
      raw_json jsonb NOT NULL DEFAULT '{}'::jsonb,
      first_seen_at timestamptz NOT NULL DEFAULT now(),
      last_seen_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS hostfully_reviews (
      id text PRIMARY KEY,
      review_uid text NOT NULL UNIQUE,
      property_uid text NOT NULL,
      rating real NOT NULL,
      review_date timestamptz NOT NULL,
      review_text text,
      source text,
      response_text text,
      maintenance_mentioned boolean NOT NULL DEFAULT false,
      suggested_category_id text,
      handled_at timestamptz,
      handled_by text,
      handled_by_role text,
      first_seen_at timestamptz NOT NULL DEFAULT now(),
      last_seen_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS hostfully_reviews_property_uid_idx
    ON hostfully_reviews(property_uid)
  `);
  await db.execute(sql`
    ALTER TABLE direct_assignments
    ADD COLUMN IF NOT EXISTS hostfully_review_id text
  `);
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS hostfully_reservations_property_uid_idx
    ON hostfully_reservations(property_uid)
  `);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS hostfully_property_links (
      id text PRIMARY KEY,
      lucha_property_id text NOT NULL UNIQUE REFERENCES lucha_properties(id) ON DELETE CASCADE,
      hostfully_property_uid text NOT NULL UNIQUE REFERENCES hostfully_properties(property_uid) ON DELETE CASCADE,
      match_source text NOT NULL DEFAULT 'manual',
      confidence real NOT NULL DEFAULT 1,
      matched_by text,
      matched_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS hostfully_webhook_events (
      id text PRIMARY KEY,
      event_id text NOT NULL UNIQUE,
      event_type text NOT NULL,
      property_uid text,
      reservation_uid text,
      payload_json jsonb NOT NULL DEFAULT '{}'::jsonb,
      status text NOT NULL DEFAULT 'received',
      error text,
      received_at timestamptz NOT NULL DEFAULT now(),
      processed_at timestamptz
    )
  `);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS direct_operational_snapshots (
      id text PRIMARY KEY,
      assignment_id text NOT NULL UNIQUE REFERENCES direct_assignments(id) ON DELETE CASCADE,
      provider_id text REFERENCES provider_profiles(id) ON DELETE SET NULL,
      status text NOT NULL,
      status_label text NOT NULL,
      occupancy text NOT NULL,
      service_window text,
      source_updated_at timestamptz,
      context_json jsonb NOT NULL DEFAULT '{}'::jsonb,
      captured_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS direct_conduct_acknowledgments (
      id text PRIMARY KEY,
      assignment_id text NOT NULL REFERENCES direct_assignments(id) ON DELETE CASCADE,
      provider_id text NOT NULL REFERENCES provider_profiles(id) ON DELETE CASCADE,
      protocol_version text NOT NULL,
      context_version text NOT NULL DEFAULT '',
      acknowledged_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`
    ALTER TABLE direct_conduct_acknowledgments
    ADD COLUMN IF NOT EXISTS context_version text NOT NULL DEFAULT ''
  `);
  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS direct_conduct_ack_assignment_provider_idx
    ON direct_conduct_acknowledgments(assignment_id, provider_id)
  `);

  // Lucha ↔ Hasi API (contract hasi-lucha-v1, plan §14): a server key per organization, signing
  // secrets with key ids, a 600 s replay memory and the Idempotency-Key store. New tables only;
  // nothing existing changes.
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS org_api_keys (
      id text PRIMARY KEY,
      org_id text NOT NULL REFERENCES direct_client_organizations(id),
      kind text NOT NULL,
      prefix text NOT NULL,
      key_hash text,
      secret_enc text,
      created_by text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz,
      revoked_at timestamptz,
      last_used_at timestamptz
    )
  `);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS org_api_keys_org_kind_idx ON org_api_keys(org_id, kind)`);
  await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS org_api_keys_key_hash_idx ON org_api_keys(key_hash)`);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS org_request_signatures (
      signature text PRIMARY KEY,
      org_id text NOT NULL,
      seen_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS org_request_signatures_seen_idx ON org_request_signatures(seen_at)`);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS org_idempotency_keys (
      id bigserial PRIMARY KEY,
      org_id text NOT NULL,
      method text NOT NULL,
      path text NOT NULL,
      key text NOT NULL,
      request_hash text NOT NULL,
      state text NOT NULL DEFAULT 'in_progress',
      response_status integer,
      response_body jsonb,
      created_at timestamptz NOT NULL DEFAULT now(),
      completed_at timestamptz
    )
  `);
  await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS org_idempotency_keys_scope_idx ON org_idempotency_keys(org_id, method, path, key)`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS org_idempotency_keys_created_idx ON org_idempotency_keys(created_at)`);

  // Lucha ↔ Hasi cases (plan §14 package 3). A case sits above the existing direct_assignments
  // (its visits); four nullable/defaulted columns on existing tables, three new tables.
  await db.execute(sql`ALTER TABLE direct_client_organizations ADD COLUMN IF NOT EXISTS lucha_staff_version integer NOT NULL DEFAULT 0`);
  await db.execute(sql`ALTER TABLE direct_client_org_properties ADD COLUMN IF NOT EXISTS external_property_id text`);
  await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS direct_client_org_properties_external_idx ON direct_client_org_properties(client_org_id, external_property_id) WHERE external_property_id IS NOT NULL`);
  await db.execute(sql`ALTER TABLE direct_assignments ADD COLUMN IF NOT EXISTS case_id text`);
  await db.execute(sql`ALTER TABLE direct_assignments ADD COLUMN IF NOT EXISTS visit_kind text NOT NULL DEFAULT 'normal'`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS direct_assignments_case_idx ON direct_assignments(case_id) WHERE case_id IS NOT NULL`);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS direct_cases (
      id text PRIMARY KEY,
      org_id text NOT NULL REFERENCES direct_client_organizations(id),
      lucha_case_id text NOT NULL,
      property_id text,
      external_property_id text NOT NULL,
      trade text NOT NULL,
      area text NOT NULL,
      urgency text NOT NULL,
      reported_at timestamptz NOT NULL,
      work_windows jsonb NOT NULL DEFAULT '[]'::jsonb,
      instructions text,
      occupancy jsonb,
      preferred_provider_id text,
      created_by_lucha_user_id text,
      created_by_name text,
      next_action jsonb,
      blocked_reason text,
      cancelled_at timestamptz,
      last_sequence integer NOT NULL DEFAULT 0,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS direct_cases_org_lucha_case_idx ON direct_cases(org_id, lucha_case_id)`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS direct_cases_org_updated_idx ON direct_cases(org_id, updated_at)`);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS direct_case_events (
      id text PRIMARY KEY,
      case_id text NOT NULL REFERENCES direct_cases(id) ON DELETE CASCADE,
      sequence integer NOT NULL,
      type text NOT NULL,
      state_kind text,
      data jsonb NOT NULL DEFAULT '{}'::jsonb,
      actor_kind text NOT NULL DEFAULT 'system',
      actor_id text,
      unique_key text,
      occurred_at timestamptz NOT NULL DEFAULT now(),
      delivered_at timestamptz,
      attempts integer NOT NULL DEFAULT 0,
      next_attempt_at timestamptz,
      last_error text
    )
  `);
  await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS direct_case_events_case_seq_idx ON direct_case_events(case_id, sequence)`);
  await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS direct_case_events_unique_key_idx ON direct_case_events(unique_key)`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS direct_case_events_pending_idx ON direct_case_events(delivered_at, next_attempt_at)`);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS org_staff_members (
      id text PRIMARY KEY,
      org_id text NOT NULL REFERENCES direct_client_organizations(id),
      lucha_user_id text NOT NULL,
      name text NOT NULL,
      phone text NOT NULL,
      role text NOT NULL,
      homes jsonb NOT NULL DEFAULT '[]'::jsonb,
      can_approve_entry boolean NOT NULL DEFAULT false,
      can_verify boolean NOT NULL DEFAULT false,
      can_confirm_price boolean NOT NULL DEFAULT false,
      language text NOT NULL DEFAULT 'en',
      phone_verified_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS org_staff_members_org_user_idx ON org_staff_members(org_id, lucha_user_id)`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS org_staff_members_phone_idx ON org_staff_members(phone)`);
  await db.execute(sql`ALTER TABLE direct_cases ADD COLUMN IF NOT EXISTS sync_state jsonb`);
  await db.execute(sql`ALTER TABLE direct_cases ADD COLUMN IF NOT EXISTS synced_at timestamptz`);
  await db.execute(sql`ALTER TABLE direct_client_organizations ADD COLUMN IF NOT EXISTS integration_base_url text`);
  await db.execute(sql`ALTER TABLE direct_client_organizations ADD COLUMN IF NOT EXISTS lucha_homes_version integer NOT NULL DEFAULT 0`);
  await db.execute(sql`ALTER TABLE direct_client_org_properties ADD COLUMN IF NOT EXISTS external_active boolean NOT NULL DEFAULT true`);

  // Lucha API money and verification (slice B): five nullable columns on direct_assignments
  // (corrective-visit link, property-manager verification, charge flag) and one small table for
  // disputed invoice lines. No amount, fee, invoice or settlement column changes.
  await db.execute(sql`ALTER TABLE direct_assignments ADD COLUMN IF NOT EXISTS follows_assignment_id text`);
  await db.execute(sql`ALTER TABLE direct_assignments ADD COLUMN IF NOT EXISTS org_verification text`);
  await db.execute(sql`ALTER TABLE direct_assignments ADD COLUMN IF NOT EXISTS org_verified_at timestamptz`);
  await db.execute(sql`ALTER TABLE direct_assignments ADD COLUMN IF NOT EXISTS charge_flagged_at timestamptz`);
  await db.execute(sql`ALTER TABLE direct_assignments ADD COLUMN IF NOT EXISTS charge_flag_reason text`);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS org_invoice_line_disputes (
      id text PRIMARY KEY,
      org_id text NOT NULL REFERENCES direct_client_organizations(id),
      line_id text NOT NULL,
      invoice_id text NOT NULL,
      assignment_id text NOT NULL,
      case_id text,
      reason text NOT NULL,
      lucha_user_id text NOT NULL,
      display_name text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      resolved_at timestamptz,
      resolved_by text
    )
  `);
  await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS org_invoice_line_disputes_open_idx ON org_invoice_line_disputes(line_id) WHERE resolved_at IS NULL`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS org_invoice_line_disputes_assignment_idx ON org_invoice_line_disputes(assignment_id)`);

  // Lucha API case control, occupancy and entry (slice C1): one small table for entry approvals
  // (visit, window, approver, guests staying, access encrypted at rest). job_property_access_grants
  // cannot hold them (it needs a chat card, stores no credentials and has no window start or approver);
  // a grant row is still what shows the access to the provider.
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS direct_entry_approvals (
      id text PRIMARY KEY,
      org_id text NOT NULL REFERENCES direct_client_organizations(id),
      case_id text NOT NULL REFERENCES direct_cases(id) ON DELETE CASCADE,
      assignment_id text NOT NULL,
      window_from timestamptz NOT NULL,
      window_to timestamptz NOT NULL,
      guests_staying boolean NOT NULL DEFAULT false,
      access_method text,
      access_enc text,
      provider_id text,
      grant_id text,
      approved_by_lucha_user_id text NOT NULL,
      approved_by_name text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      ended_at timestamptz,
      end_reason text,
      ended_by text,
      access_dropped_at timestamptz
    )
  `);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS direct_entry_approvals_assignment_idx ON direct_entry_approvals(assignment_id)`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS direct_entry_approvals_active_idx ON direct_entry_approvals(ended_at)`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS direct_entry_approvals_grant_idx ON direct_entry_approvals(grant_id)`);

  // Lucha API staff actions (slice C2, plan §8.2 and §14): one small table for the decisions a named
  // Lucha person must take, with owner, backups, deadline, reminder/escalation steps and outcome. No
  // existing table holds a per-person deadline with reminders and escalations.
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS direct_case_staff_actions (
      id text PRIMARY KEY,
      org_id text NOT NULL REFERENCES direct_client_organizations(id),
      case_id text NOT NULL REFERENCES direct_cases(id) ON DELETE CASCADE,
      assignment_id text,
      kind text NOT NULL,
      subject_key text NOT NULL,
      ref_id text,
      data jsonb NOT NULL DEFAULT '{}'::jsonb,
      owner_lucha_user_id text,
      backup_lucha_user_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
      assigned_lucha_user_id text,
      status text NOT NULL DEFAULT 'open',
      generation integer NOT NULL DEFAULT 1,
      remind_at timestamptz,
      due_at timestamptz NOT NULL,
      reminder_count integer NOT NULL DEFAULT 0,
      reminded_at timestamptz,
      escalation_count integer NOT NULL DEFAULT 0,
      escalated_at timestamptz,
      resolved_at timestamptz,
      resolved_by text,
      resolved_by_lucha_user_id text,
      outcome text,
      note text,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS direct_case_staff_actions_open_subject_idx ON direct_case_staff_actions(subject_key) WHERE status = 'open'`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS direct_case_staff_actions_case_idx ON direct_case_staff_actions(case_id)`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS direct_case_staff_actions_open_idx ON direct_case_staff_actions(status, due_at)`);

  // Lucha API, Provider conversation (routes/org-api-messages.ts): a message Lucha sends through the
  // API has no Hasi account as sender, so who wrote it (staff member or Lucha's AI), the label the
  // provider sees, the subject and the last delivery state told to Lucha live on the message itself.
  await db.execute(sql`ALTER TABLE job_messages ADD COLUMN IF NOT EXISTS org_meta jsonb`);

  // Lucha API, AI coordination (slice F, plan §5–6 and §14 ai_coordination_requests): the queue of
  // requests to Lucha's coordinator (retries, outage handling, audit), its proposals (addressed by id
  // for supervised approval, unique per organization), the per-organization mode and outage state, and
  // the commitments the coordinator recorded on a case. No existing table holds any of these.
  await db.execute(sql`ALTER TABLE direct_client_organizations ADD COLUMN IF NOT EXISTS ai_coordination_mode text NOT NULL DEFAULT 'off'`);
  await db.execute(sql`ALTER TABLE direct_client_organizations ADD COLUMN IF NOT EXISTS ai_coordination_state jsonb`);
  await db.execute(sql`ALTER TABLE direct_cases ADD COLUMN IF NOT EXISTS commitments jsonb`);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS ai_coordination_requests (
      id text PRIMARY KEY,
      org_id text NOT NULL REFERENCES direct_client_organizations(id),
      case_id text REFERENCES direct_cases(id) ON DELETE CASCADE,
      mode text NOT NULL,
      trigger text,
      trigger_keys jsonb NOT NULL DEFAULT '[]'::jsonb,
      trigger_sequence integer NOT NULL DEFAULT 0,
      status text NOT NULL DEFAULT 'pending',
      attempts integer NOT NULL DEFAULT 0,
      next_attempt_at timestamptz,
      last_error text,
      input_hash text,
      based_on_sequence integer,
      sent_at timestamptz,
      decided_at timestamptz,
      decided_by text,
      decision jsonb,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS ai_coordination_requests_pending_idx ON ai_coordination_requests(case_id) WHERE status = 'pending'`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS ai_coordination_requests_org_status_idx ON ai_coordination_requests(org_id, status)`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS ai_coordination_requests_case_idx ON ai_coordination_requests(case_id, created_at)`);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS ai_coordination_proposals (
      id text PRIMARY KEY,
      org_id text NOT NULL REFERENCES direct_client_organizations(id),
      case_id text NOT NULL REFERENCES direct_cases(id) ON DELETE CASCADE,
      request_id text,
      proposal_id text NOT NULL,
      action text NOT NULL,
      params jsonb NOT NULL DEFAULT '{}'::jsonb,
      reason text,
      status text NOT NULL,
      refusal text,
      decision text,
      decided_by_lucha_user_id text,
      decided_by_name text,
      decided_at timestamptz,
      executed_at timestamptz,
      result jsonb,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS ai_coordination_proposals_org_pid_idx ON ai_coordination_proposals(org_id, proposal_id)`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS ai_coordination_proposals_case_idx ON ai_coordination_proposals(case_id, status)`);

  // Lucha ↔ Hasi slice E: calls and night dispatch (plan §11.0, §14 direct_case_calls). Lucha's number
  // places every call; Hasi keeps who, when, result, duration and cost, never a number (last 4 digits only).
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS direct_case_calls (
      id text PRIMARY KEY,
      org_id text NOT NULL REFERENCES direct_client_organizations(id),
      case_id text NOT NULL REFERENCES direct_cases(id) ON DELETE CASCADE,
      assignment_id text,
      provider_id text,
      direction text NOT NULL,
      lucha_call_id text,
      request_key text,
      requested_by_lucha_user_id text,
      requested_by_name text,
      number_last4 text,
      status text NOT NULL,
      attempt integer,
      result text,
      accepted boolean,
      answered boolean,
      answered_by text,
      duration_seconds integer,
      cost_amount real,
      cost_currency text,
      expires_at timestamptz,
      provider_told_at timestamptz,
      last_error text,
      result_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS direct_case_calls_org_lucha_call_idx ON direct_case_calls(org_id, lucha_call_id) WHERE lucha_call_id IS NOT NULL`);
  await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS direct_case_calls_live_dispatch_idx ON direct_case_calls(case_id) WHERE direction = 'night_dispatch' AND status = 'dialing'`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS direct_case_calls_case_idx ON direct_case_calls(case_id, created_at)`);
  // A provider's consent to night dispatch calls (null = no night calls).
  await db.execute(sql`ALTER TABLE provider_profiles ADD COLUMN IF NOT EXISTS night_calls_at timestamptz`);
  // Hands-off (Michael, 17 Nov 2026): Hasi offers this organization's case visits to providers by itself.
  await db.execute(sql`ALTER TABLE direct_client_organizations ADD COLUMN IF NOT EXISTS hands_off boolean NOT NULL DEFAULT false`);
  // Hands-off monthly invoice run (lib/orgHandsOffInvoicing): one row per organization, provider and month,
  // so several server instances never issue the same invoice twice and failed steps are retried (bounded).
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS direct_invoice_runs (
      id text PRIMARY KEY,
      client_org_id text NOT NULL REFERENCES direct_client_organizations(id),
      provider_id text NOT NULL REFERENCES provider_profiles(id),
      period text NOT NULL,
      status text NOT NULL DEFAULT 'pending',
      invoice_id text,
      attempts integer NOT NULL DEFAULT 0,
      email_attempts integer NOT NULL DEFAULT 0,
      claimed_at timestamptz,
      last_error text,
      emailed_at timestamptz,
      admin_copied_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS direct_invoice_runs_uniq ON direct_invoice_runs(client_org_id, provider_id, period)`);
  // Autonomy round (A10): failed emails are retried from the outbox, except those with attachments (not kept there).
  await db.execute(sql`ALTER TABLE email_outbox ADD COLUMN IF NOT EXISTS attachment_count integer NOT NULL DEFAULT 0`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS email_outbox_failed_idx ON email_outbox(status, created_at) WHERE status = 'failed'`);
}

const SALT = process.env.PASSWORD_SALT ?? "hasi-aruba-salt";

function hashPassword(plain: string): string {
  return createHash("sha256").update(`${SALT}:${plain}`).digest("hex");
}

// The category lists live in lib/serviceCategories.ts (nine public, seven Hasi Direct; the merged ones inactive).
const CATEGORIES = SERVICE_CATEGORY_SEED;

const AREAS = [
  { id: "area-001", name: "Oranjestad", nameEs: "Oranjestad" },
  { id: "area-002", name: "Noord", nameEs: "Noord" },
  { id: "area-003", name: "Eagle Beach / Manchebo", nameEs: "Eagle Beach / Manchebo" },
  { id: "area-004", name: "Palm Beach", nameEs: "Palm Beach" },
  { id: "area-005", name: "Santa Cruz", nameEs: "Santa Cruz" },
  { id: "area-006", name: "Savaneta", nameEs: "Savaneta" },
  { id: "area-007", name: "San Nicolas", nameEs: "San Nicolas" },
  { id: "area-008", name: "Paradera", nameEs: "Paradera" },
  { id: "area-009", name: "Tanki Leendert", nameEs: "Tanki Leendert" },
  { id: "area-010", name: "Bubali", nameEs: "Bubali" },
  { id: "area-011", name: "Piedra Plat", nameEs: "Piedra Plat" },
  { id: "area-012", name: "Anywhere in Aruba", nameEs: "Cualquier lugar en Aruba" },
];

const DIRECT_CATEGORIES = DIRECT_CATEGORY_SEED;

/**
 * The public categories and Hasi Direct job types: seeded when missing, then the 17 Nov 2026 lists
 * (nine public, seven Direct) and the merged categories' references. Safe to run on every start.
 */
export async function seedCategories(): Promise<void> {
  const existingCats = await db.select({ id: serviceCategoriesTable.id }).from(serviceCategoriesTable).limit(1);
  if (existingCats.length === 0) {
    await db.insert(serviceCategoriesTable).values(CATEGORIES);
    logger.info(`Seeded ${CATEGORIES.length} categories`);
  }

  // ── Category lists ──────────────────────────────────────────────────────────
  // Runs on every boot; all operations are safe to re-run. Never re-creates or switches back on a
  // merged category (they are seeded inactive; an admin may still switch one back on by hand).
  {
    // Handyman & Maintenance if missing (installs from before it existed).
    const handyman = PUBLIC_CATEGORIES.find((c) => c.id === "cat-000")!;
    await db.insert(serviceCategoriesTable).values(handyman).onConflictDoNothing();

    // Legacy seed.ts used sequential IDs, so "Other" may be cat-022 (not cat-099): rename it by slug.
    // It is merged into Handyman & Maintenance, so it is not switched on.
    await db.update(serviceCategoriesTable)
      .set({ name: "Other Property Maintenance", nameEs: "Otro Mantenimiento de Propiedad", slug: "other-property-maintenance" })
      .where(eq(serviceCategoriesTable.slug, "other"));

    // Hide non-property categories (preserved in DB; admin can re-enable)
    await db.update(serviceCategoriesTable)
      .set({ isActive: false })
      .where(inArray(serviceCategoriesTable.id, ["cat-017", "cat-018", "cat-019", "cat-020", "cat-021"]));
  }

  await db.insert(directCategoriesTable)
    .values(DIRECT_CATEGORIES)
    .onConflictDoNothing();

  // Nine public categories / seven Direct job types (17 Nov 2026): names and order once, then the
  // merged categories' references move over (every boot, idempotent).
  try {
    await applyCategoryLists();
    await mergeCategoryReferences();
  } catch (err) {
    logger.error({ err }, "Category merge failed; it is retried on the next start");
  }
}

export async function runSeed(): Promise<void> {
  // WhatsApp channel tables first and on their own, so a failure in a later seed step can't leave
  // the webhook live without its tables (see lib/whatsapp/migrate.ts for why they exist).
  await ensureWhatsappTables().catch((err) => logger.error({ err }, "WhatsApp tables could not be created"));
  // Run schema migrations first (idempotent)
  await runSchemaMigrations();

  await seedCategories();

  const existingAreas = await db.select({ id: arubaAreasTable.id }).from(arubaAreasTable).limit(1);
  if (existingAreas.length === 0) {
    await db.insert(arubaAreasTable).values(AREAS);
    logger.info(`Seeded ${AREAS.length} areas`);
  }

  const existingAdmin = await db.select({ id: adminAccountsTable.id }).from(adminAccountsTable).where(eq(adminAccountsTable.email, "admin@hasiaruba.com")).limit(1);
  if (existingAdmin.length === 0) {
    await db.insert(adminAccountsTable).values({
      id: "admin-001",
      email: "admin@hasiaruba.com",
      passwordHash: hashPassword("admin123"),
      name: "Hasi Admin",
      role: "admin",
    });
    logger.info("Created admin account: admin@hasiaruba.com / admin123");
  }

  const existingRasmijn = await db.select({ id: adminAccountsTable.id }).from(adminAccountsTable).where(eq(adminAccountsTable.email, "rasmijn2025@gmail.com")).limit(1);
  if (existingRasmijn.length === 0) {
    await db.insert(adminAccountsTable).values({
      id: "admin-002",
      email: "rasmijn2025@gmail.com",
      passwordHash: hashPassword("alex2000"),
      name: "Admin",
      role: "admin",
    });
    logger.info("Created admin account: rasmijn2025@gmail.com");
  }

  const existingSettings = await db.select({ id: platformSettingsTable.id }).from(platformSettingsTable).where(eq(platformSettingsTable.id, "singleton")).limit(1);
  if (existingSettings.length === 0) {
    await db.insert(platformSettingsTable).values({ id: "singleton" });
    logger.info("Created platform settings");
  }

  // Seed: Lucha Aruba client organization
  const existingLuchaAruba = await db.select({ id: directClientOrganizationsTable.id })
    .from(directClientOrganizationsTable).where(eq(directClientOrganizationsTable.id, "org-lucha-aruba")).limit(1);
  if (existingLuchaAruba.length === 0) {
    await db.insert(directClientOrganizationsTable).values({
      id: "org-lucha-aruba",
      name: "Lucha Aruba",
      financeEmail: "finance@luchaaruba.com",
      generalContactEmail: "info@luchaaruba.com",
      defaultCurrency: "AWG",
      preferredInvoiceLanguage: "en",
      invoiceCutoffDay: 25,
      invoiceSchedule: "monthly",
      isActive: true,
    });
    logger.info("Seeded Lucha Aruba client organization");
  }

  // Do not create a provider account implicitly. When Coolair exists, this
  // establishes the exact Lucha Plumbing default and its permanent fee basis.
  const [plumbing] = await db.select({ id: serviceCategoriesTable.id }).from(serviceCategoriesTable)
    .where(sql`lower(${serviceCategoriesTable.name}) = 'plumbing'`).limit(1);
  const [coolair] = await db.select({ id: providerProfilesTable.id }).from(providerProfilesTable)
    .where(sql`lower(${providerProfilesTable.displayName}) = 'coolair solution and cleaning services' OR lower(${providerProfilesTable.companyName}) = 'coolair solution and cleaning services'`).limit(1);
  if (plumbing && coolair) {
    const [existingRule] = await db.select({ id: providerFeeRulesTable.id }).from(providerFeeRulesTable)
      .where(and(eq(providerFeeRulesTable.providerId, coolair.id), eq(providerFeeRulesTable.clientOrgId, "org-lucha-aruba"), eq(providerFeeRulesTable.categoryId, plumbing.id))).limit(1);
    if (!existingRule) {
      await db.insert(providerFeeRulesTable).values({
        id: "rule-lucha-coolair-plumbing",
        providerId: coolair.id,
        clientOrgId: "org-lucha-aruba",
        categoryId: plumbing.id,
        name: "Plumbing Fee",
        percentage: 50,
        feeBasis: "labor_only",
        isActive: true,
      });
      logger.info("Seeded Lucha Plumbing → Coolair settlement rule");
    } else {
      // Keep the seeded rule's customer-facing label stable after an earlier
      // startup may have created it with the longer internal description.
      await db.update(providerFeeRulesTable)
        .set({ name: "Plumbing Fee" })
        .where(eq(providerFeeRulesTable.id, existingRule.id));
    }
  }

  // Seed: Test org manager account for org-lucha-aruba (development only)
  // This fixture is intentionally restricted to non-production environments.
  // In production, org accounts are created by admins via POST /api/admin/org/users.
  if (process.env.NODE_ENV !== "production") {
    const existingOrgManager = await db.select({ id: orgAccountsTable.id })
      .from(orgAccountsTable).where(eq(orgAccountsTable.email, "manager@luchaaruba.com")).limit(1);
    if (existingOrgManager.length === 0) {
      await db.insert(orgAccountsTable).values({
        id: "orgacc-lucha-manager-001",
        orgId: "org-lucha-aruba",
        email: "manager@luchaaruba.com",
        passwordHash: hashPassword("manager123"),
        hasPassword: true,
        name: "Lucha Manager",
        role: "manager",
        isActive: true,
        invitedBy: "admin-001",
      });
      logger.info("Seeded test org manager: manager@luchaaruba.com (dev only)");
    }
  }

  const existingTiers = await db.select({ id: pricingTiersTable.id }).from(pricingTiersTable).limit(1);
  if (existingTiers.length === 0) {
    await db.insert(pricingTiersTable).values([
      { id: "tier-1", minAwg: 0, maxAwg: 149.99, feeType: "flat", feeValue: 10, sortOrder: 1 },
      { id: "tier-2", minAwg: 150, maxAwg: 299.99, feeType: "flat", feeValue: 15, sortOrder: 2 },
      { id: "tier-3", minAwg: 300, maxAwg: 999.99, feeType: "percentage", feeValue: 10, sortOrder: 3 },
      { id: "tier-4", minAwg: 1000, maxAwg: 2499.99, feeType: "percentage", feeValue: 7.5, sortOrder: 4 },
      { id: "tier-5", minAwg: 2500, maxAwg: null, feeType: "percentage", feeValue: 5, sortOrder: 5 },
    ]);
    logger.info("Seeded 5 pricing tiers");
  }

  // Migration: invoice_sequence table (used by Direct invoice finalization)
  try {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS invoice_sequence (
        id text PRIMARY KEY,
        last_number integer NOT NULL DEFAULT 0
      )
    `);
    logger.info("Schema migration applied: invoice_sequence table");
  } catch (err) {
    logger.warn({ err }, "invoice_sequence migration check failed (may already exist)");
  }

  // Migration: Hasi Direct invoice tables (Task #108)
  try {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS direct_invoices (
        id text PRIMARY KEY,
        provider_id text NOT NULL REFERENCES provider_profiles(id),
        client_org_id text NOT NULL REFERENCES direct_client_organizations(id),
        invoice_number text,
        billing_period text,
        status text NOT NULL DEFAULT 'draft',
        language text NOT NULL DEFAULT 'en',
        invoice_date text,
        subtotal real NOT NULL DEFAULT 0,
        tax_amount real NOT NULL DEFAULT 0,
        total_amount real NOT NULL DEFAULT 0,
        currency text NOT NULL DEFAULT 'AWG',
        pdf_storage_key text,
        proof_of_work_pdf_storage_key text,
        finalized_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS direct_invoice_jobs (
        id text PRIMARY KEY,
        invoice_id text NOT NULL REFERENCES direct_invoices(id),
        eligible_job_id text NOT NULL REFERENCES direct_eligible_jobs(id),
        assignment_id text NOT NULL,
        approved_amount real NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    logger.info("Schema migration applied: direct_invoices + direct_invoice_jobs tables");
  } catch (err) {
    logger.warn({ err }, "direct_invoices migration check failed (may already exist)");
  }

  // Migration: Task #109 — invoice status tracking columns + reminder table
  try {
    await db.execute(sql`
      ALTER TABLE direct_invoices
        ADD COLUMN IF NOT EXISTS downloaded_at timestamptz,
        ADD COLUMN IF NOT EXISTS marked_sent_at timestamptz,
        ADD COLUMN IF NOT EXISTS marked_sent_by text,
        ADD COLUMN IF NOT EXISTS paid_at timestamptz,
        ADD COLUMN IF NOT EXISTS paid_by text
    `);
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS direct_invoice_reminders (
        id text PRIMARY KEY,
        provider_id text NOT NULL REFERENCES provider_profiles(id),
        client_org_id text NOT NULL REFERENCES direct_client_organizations(id),
        reminder_type text NOT NULL,
        cycle_key text NOT NULL,
        sent_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    // Idempotently rename old billing_month column if a previous boot created it
    await db.execute(sql`
      ALTER TABLE direct_invoice_reminders
        RENAME COLUMN billing_month TO cycle_key
    `).catch(() => null);
    // Unique constraint for deduplication (safe across concurrent instances)
    await db.execute(sql`
      CREATE UNIQUE INDEX IF NOT EXISTS direct_invoice_reminders_uniq
        ON direct_invoice_reminders (provider_id, client_org_id, reminder_type, cycle_key)
    `);
    logger.info("Schema migration applied: direct_invoices status columns + reminder table");
  } catch (err) {
    logger.warn({ err }, "direct_invoice status migration check failed (may already exist)");
  }

  // Migration: Task #110 — reviews table extensions for Hasi Direct admin reviews
  try {
    // Make job_id nullable so direct reviews (which have no marketplace job) can be stored
    await db.execute(sql`ALTER TABLE reviews ALTER COLUMN job_id DROP NOT NULL`).catch(() => null);
    await db.execute(sql`
      ALTER TABLE reviews
        ADD COLUMN IF NOT EXISTS direct_assignment_id text,
        ADD COLUMN IF NOT EXISTS review_type text NOT NULL DEFAULT 'customer',
        ADD COLUMN IF NOT EXISTS professionalism_rating real,
        ADD COLUMN IF NOT EXISTS reviewer_admin_email text,
        ADD COLUMN IF NOT EXISTS hidden_at timestamptz,
        ADD COLUMN IF NOT EXISTS edit_history_json text
    `);
    // One review per direct assignment (partial unique — only enforced when not null)
    await db.execute(sql`
      CREATE UNIQUE INDEX IF NOT EXISTS reviews_direct_assignment_unique
        ON reviews (direct_assignment_id)
       WHERE direct_assignment_id IS NOT NULL
    `);
    logger.info("Schema migration applied: reviews direct-assignment columns");
  } catch (err) {
    logger.warn({ err }, "reviews direct-assignment migration check failed (may already exist)");
  }

  // Migration: Task #128 — replace access_instructions with map_link + location_note
  try {
    await db.execute(sql`
      ALTER TABLE direct_assignments
        ADD COLUMN IF NOT EXISTS map_link text,
        ADD COLUMN IF NOT EXISTS location_note text
    `);
    // One-time data migration: copy existing access_instructions into location_note (fallback)
    await db.execute(sql`
      UPDATE direct_assignments
         SET location_note = access_instructions
       WHERE access_instructions IS NOT NULL
         AND access_instructions <> ''
         AND location_note IS NULL
    `);
    logger.info("Schema migration applied: direct_assignments map_link + location_note columns");
  } catch (err) {
    logger.warn({ err }, "direct_assignments map_link/location_note migration failed (may already exist)");
  }

  // Migration: Task #111 — unique index on direct_invoice_jobs.eligible_job_id
  // Invariant: each eligible job may appear in at most one active (non-cancelled) invoice.
  // Cancelled invoices' junction rows are deleted transactionally by the POST /invoices
  // creation endpoint when a replacement invoice is created, so the unique index remains
  // unconditional: cancelled invoice junction rows are removed before new ones are inserted.
  //
  // Safety: there was a period where the constraint was absent, so duplicate rows are a
  // credible production state. We detect duplicates first. If none exist, we create the
  // index. If duplicates are found, we log their details for operator resolution and skip
  // index creation — the application-layer pre-checks in POST/PATCH still guard against
  // new duplicates, and a subsequent deployment can re-run once the data is cleaned.
  // The whole block is wrapped in try/catch so a failure does NOT abort startup.
  try {
    const dupCheck = await db.execute(sql`
      SELECT eligible_job_id, count(*) AS cnt, array_agg(invoice_id) AS invoice_ids
      FROM direct_invoice_jobs
      GROUP BY eligible_job_id
      HAVING count(*) > 1
    `);
    const dupRows = (dupCheck.rows ?? []) as Array<{ eligible_job_id: string; cnt: string; invoice_ids: string[] }>;

    if (dupRows.length > 0) {
      // Duplicates found — do NOT delete them (could corrupt finalized invoice history).
      // Log details so an operator can inspect and resolve, then skip index creation.
      logger.error(
        { duplicates: dupRows.map(r => ({ eligibleJobId: r.eligible_job_id, invoiceIds: r.invoice_ids })) },
        `direct_invoice_jobs: ${dupRows.length} eligible_job_id(s) have duplicate junction rows — ` +
        "skipping unique-index creation to preserve history. " +
        "Cancel the extra invoices and redeploy to resolve.",
      );
    } else {
      // No duplicates — idempotent index creation (silent if already exists)
      await db.execute(sql`
        CREATE UNIQUE INDEX IF NOT EXISTS direct_invoice_jobs_eligible_job_id_unique
          ON direct_invoice_jobs (eligible_job_id)
      `);
      logger.info("Schema migration applied: direct_invoice_jobs eligible_job_id unique index");
    }
  } catch (err) {
    // Log and continue — application-layer pre-checks remain active
    logger.error({ err }, "direct_invoice_jobs unique-index migration failed — continuing without DB-level uniqueness guard");
  }

  // Migration: direct_assignment_media — object-storage paths for direct assignment photos
  try {
    await db.execute(sql`
      CREATE TABLE IF NOT EXISTS direct_assignment_media (
        id text PRIMARY KEY,
        assignment_id text NOT NULL REFERENCES direct_assignments(id),
        url text NOT NULL,
        media_type text NOT NULL DEFAULT 'photo',
        created_at timestamptz NOT NULL DEFAULT now()
      )
    `);
    await db.execute(sql`CREATE INDEX IF NOT EXISTS direct_assignment_media_assignment_id_idx ON direct_assignment_media(assignment_id)`);
    await db.execute(sql`CREATE UNIQUE INDEX IF NOT EXISTS direct_assignment_media_url_unique ON direct_assignment_media(url)`);
    logger.info("Schema migration applied: direct_assignment_media table");
  } catch (err: any) {
    logger.warn({ err }, "direct_assignment_media migration check failed (may already exist)");
  }


  // Backfill: Task #132 — include materials cost in direct eligible job approved amount.
  // Eligible jobs created before this fix stored only the labor amount (completionFinalAmount).
  // Rules:
  //  - Only touches uninvoiced rows (invoicedAt IS NULL) so finalized PDFs are unchanged.
  //  - Skips rows where the admin explicitly overrode the amount (adminApprovedAmountReason IS
  //    NOT NULL), since the admin made a deliberate all-in decision.
  //  - For each corrected eligible job that belongs to a draft invoice, also updates the
  //    junction-row snapshot amount and recomputes the invoice subtotal/tax/total atomically.
  try {
    // Step 1: find eligible jobs that need correction (no admin override, uninvoiced)
    const candidateRows = await db
      .select({
        eligibleJobId: directEligibleJobsTable.id,
        currentApprovedAmount: directEligibleJobsTable.approvedAmount,
        providerId: directEligibleJobsTable.providerId,
        labor: directAssignmentsTable.completionFinalAmount,
        breakdownJson: directAssignmentsTable.completionBreakdownJson,
      })
      .from(directEligibleJobsTable)
      .innerJoin(directAssignmentsTable, eq(directAssignmentsTable.id, directEligibleJobsTable.assignmentId))
      .where(and(
        isNull(directEligibleJobsTable.invoicedAt),
        isNull(directAssignmentsTable.adminApprovedAmountReason), // no admin override
      ));

    // Filter to jobs with actual materials whose stored amount is not yet correct
    const jobsToFix = candidateRows.flatMap(row => {
      let breakdown: Array<{ label: string; amount: number }> = [];
      try { breakdown = JSON.parse(row.breakdownJson ?? "[]"); } catch { return []; }
      const materialsTotal = breakdown.reduce((s, item) => s + (Number(item.amount) || 0), 0);
      if (materialsTotal <= 0) return [];
      const correctTotal = (Number(row.labor ?? 0)) + materialsTotal;
      if (Math.abs((row.currentApprovedAmount ?? 0) - correctTotal) < 0.001) return []; // already correct
      return [{ ...row, correctTotal }];
    });

    if (jobsToFix.length === 0) {
      // Nothing to backfill — skip the rest of the try block but continue with later migrations
      logger.info("Backfill: no eligible jobs needed materials-amount correction");
    } else {

    // Step 2: update eligible job approvedAmount for each job
    for (const job of jobsToFix) {
      await db.update(directEligibleJobsTable)
        .set({ approvedAmount: job.correctTotal })
        .where(and(
          eq(directEligibleJobsTable.id, job.eligibleJobId),
          isNull(directEligibleJobsTable.invoicedAt), // safety guard
        ));
    }

    // Step 3: find any draft invoices that contain these eligible jobs
    const fixedIds = jobsToFix.map(j => j.eligibleJobId);
    const affectedJunctions = await db
      .select({
        junctionId: directInvoiceJobsTable.id,
        invoiceId: directInvoiceJobsTable.invoiceId,
        eligibleJobId: directInvoiceJobsTable.eligibleJobId,
      })
      .from(directInvoiceJobsTable)
      .innerJoin(directInvoicesTable, eq(directInvoicesTable.id, directInvoiceJobsTable.invoiceId))
      .where(and(
        inArray(directInvoiceJobsTable.eligibleJobId, fixedIds),
        eq(directInvoicesTable.status, "draft"),
      ));

    const affectedInvoiceIds = [...new Set(affectedJunctions.map(j => j.invoiceId))];

    // Step 4: for each draft invoice, update junction row amounts then recompute totals
    for (const invoiceId of affectedInvoiceIds) {
      // Update junction-row snapshots for the jobs being corrected in this invoice
      for (const junc of affectedJunctions.filter(j => j.invoiceId === invoiceId)) {
        const fixedJob = jobsToFix.find(j => j.eligibleJobId === junc.eligibleJobId)!;
        await db.update(directInvoiceJobsTable)
          .set({ approvedAmount: fixedJob.correctTotal })
          .where(eq(directInvoiceJobsTable.id, junc.junctionId));
      }

      // Recompute subtotal from all junction rows in this invoice (not just corrected ones)
      const allJunctions = await db
        .select({ approvedAmount: directInvoiceJobsTable.approvedAmount })
        .from(directInvoiceJobsTable)
        .where(eq(directInvoiceJobsTable.invoiceId, invoiceId));
      const newSubtotal = allJunctions.reduce((s, j) => s + (j.approvedAmount ?? 0), 0);

      // Tax is no longer calculated from the template — force to zero on all drafts.
      await db.update(directInvoicesTable)
        .set({ subtotal: newSubtotal, taxAmount: 0, totalAmount: newSubtotal })
        .where(and(
          eq(directInvoicesTable.id, invoiceId),
          eq(directInvoicesTable.status, "draft"), // safety guard — never touch finalized invoices
        ));
    }

    logger.info(
      { jobsFixed: jobsToFix.length, draftInvoicesUpdated: affectedInvoiceIds.length },
      "Backfill: updated eligible job approved amounts to include materials",
    );
    } // end else (jobsToFix.length > 0)
  } catch (err) {
    logger.warn({ err }, "Backfill for eligible job materials amounts failed — will retry on next boot");
  }

  // Migration: Hasi Assist — AI writing feature audit table + platform_settings toggles.
  // Runs on every boot; all statements use IF NOT EXISTS so they are idempotent.
  // Each statement is wrapped individually so one failure never silently skips the rest.
  for (const { label, stmt } of [
    { label: "CREATE ai_assist_events", stmt: sql`CREATE TABLE IF NOT EXISTS ai_assist_events (
        id text PRIMARY KEY,
        tenant_id text NOT NULL,
        user_id text NOT NULL,
        user_role text NOT NULL,
        feature_type text NOT NULL,
        related_record_id text,
        prompt_version text NOT NULL DEFAULT 'v1',
        model_name text NOT NULL,
        request_status text NOT NULL DEFAULT 'pending',
        sanitized_input text,
        sanitized_input_hash text,
        ai_draft text,
        final_approved_text text,
        approved_by_user text,
        approved_at timestamptz,
        input_tokens integer,
        output_tokens integer,
        estimated_cost real,
        error_code text,
        created_at timestamptz NOT NULL DEFAULT now()
      )` },
    { label: "INDEX user_id",   stmt: sql`CREATE INDEX IF NOT EXISTS ai_assist_events_user_id_idx   ON ai_assist_events(user_id)` },
    { label: "INDEX tenant_id", stmt: sql`CREATE INDEX IF NOT EXISTS ai_assist_events_tenant_id_idx ON ai_assist_events(tenant_id)` },
    { label: "INDEX created_at",stmt: sql`CREATE INDEX IF NOT EXISTS ai_assist_events_created_at_idx ON ai_assist_events(created_at)` },
    { label: "ADD assist_enabled",              stmt: sql`ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS assist_enabled boolean NOT NULL DEFAULT false` },
    { label: "ADD assist_job_enabled",          stmt: sql`ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS assist_job_enabled boolean NOT NULL DEFAULT true` },
    { label: "ADD assist_provider_enabled",     stmt: sql`ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS assist_provider_enabled boolean NOT NULL DEFAULT true` },
    { label: "ADD assist_completion_enabled",   stmt: sql`ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS assist_completion_enabled boolean NOT NULL DEFAULT true` },
    { label: "ADD assist_translation_enabled",  stmt: sql`ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS assist_translation_enabled boolean NOT NULL DEFAULT true` },
    { label: "ADD assist_daily_limit_per_user", stmt: sql`ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS assist_daily_limit_per_user integer NOT NULL DEFAULT 20` },
    { label: "ADD assist_hourly_limit_per_user",stmt: sql`ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS assist_hourly_limit_per_user integer NOT NULL DEFAULT 10` },
    { label: "ADD assist_daily_limit_per_org",  stmt: sql`ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS assist_daily_limit_per_org integer NOT NULL DEFAULT 100` },
    { label: "ADD assist_model_override",       stmt: sql`ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS assist_model_override text` },
  ] as const) {
    try {
      await db.execute(stmt);
    } catch (err: any) {
      logger.warn({ err, step: label }, "Hasi Assist migration step failed");
    }
  }
  logger.info("Hasi Assist schema migration complete");

  // Migration: optional receipt photo on direct assignment completion submissions.
  await db.execute(sql`ALTER TABLE direct_assignments ADD COLUMN IF NOT EXISTS completion_receipt_url text`);

  // Migration: On-call request system — timing_type, on-call protected fields, on_call_responses table.
  // All statements use IF NOT EXISTS / ADD COLUMN IF NOT EXISTS so they are idempotent.
  for (const { label, stmt } of [
    // ── customer_requests additions ──────────────────────────────────────────
    { label: "ADD timing_type",
      stmt: sql`ALTER TABLE customer_requests ADD COLUMN IF NOT EXISTS timing_type text NOT NULL DEFAULT 'standard'` },
    { label: "ADD contact_person",
      stmt: sql`ALTER TABLE customer_requests ADD COLUMN IF NOT EXISTS contact_person text` },
    { label: "ADD contact_number_oncall",
      stmt: sql`ALTER TABLE customer_requests ADD COLUMN IF NOT EXISTS contact_number_oncall text` },
    { label: "ADD access_instructions_oncall",
      stmt: sql`ALTER TABLE customer_requests ADD COLUMN IF NOT EXISTS access_instructions_oncall text` },
    { label: "ADD map_link_oncall",
      stmt: sql`ALTER TABLE customer_requests ADD COLUMN IF NOT EXISTS map_link_oncall text` },
    { label: "ADD preferred_hourly_rate_awg",
      stmt: sql`ALTER TABLE customer_requests ADD COLUMN IF NOT EXISTS preferred_hourly_rate_awg integer` },
    { label: "ADD max_authorized_amount_awg",
      stmt: sql`ALTER TABLE customer_requests ADD COLUMN IF NOT EXISTS max_authorized_amount_awg integer` },
    // ── on_call_responses table ──────────────────────────────────────────────
    { label: "CREATE on_call_responses",
      stmt: sql`CREATE TABLE IF NOT EXISTS on_call_responses (
        id text PRIMARY KEY,
        request_id text NOT NULL REFERENCES customer_requests(id),
        provider_id text NOT NULL,
        response_type text NOT NULL,
        arrival_estimate_minutes integer,
        callout_fee_awg integer,
        hourly_rate_awg integer,
        fixed_quote_awg integer,
        inspection_required boolean NOT NULL DEFAULT false,
        note text,
        is_selected boolean NOT NULL DEFAULT false,
        selected_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now()
      )` },
    { label: "INDEX on_call_responses request_id",
      stmt: sql`CREATE INDEX IF NOT EXISTS on_call_responses_request_id_idx ON on_call_responses(request_id)` },
    { label: "UNIQUE on_call_responses request+provider",
      stmt: sql`CREATE UNIQUE INDEX IF NOT EXISTS on_call_responses_request_provider_idx ON on_call_responses(request_id, provider_id)` },
  ] as const) {
    try {
      await db.execute(stmt);
    } catch (err: any) {
      logger.warn({ err, step: label }, "On-call schema migration step failed");
    }
  }
  logger.info("Schema migration applied: on-call timing_type + on_call_responses table");

  // Migration: whatsapp_sent_at on direct_assignment_invites — tracks whether the admin has
  // manually sent the WhatsApp invite message for each Hasi Direct invite row.
  await db.execute(sql`ALTER TABLE direct_assignment_invites ADD COLUMN IF NOT EXISTS whatsapp_sent_at timestamptz`);

  // Migration: Separate company name and legal name on provider profiles
  // Adds three new identity columns and backfills companyName from displayName for existing rows.
  await db.execute(sql`ALTER TABLE provider_profiles ADD COLUMN IF NOT EXISTS company_name text NOT NULL DEFAULT ''`);
  await db.execute(sql`ALTER TABLE provider_profiles ADD COLUMN IF NOT EXISTS legal_first_name text NOT NULL DEFAULT ''`);
  await db.execute(sql`ALTER TABLE provider_profiles ADD COLUMN IF NOT EXISTS legal_last_name text NOT NULL DEFAULT ''`);
  // Backfill: populate company_name from display_name for any rows that still have the empty default
  await db.execute(sql`UPDATE provider_profiles SET company_name = display_name WHERE company_name = '' AND display_name <> ''`);
  // Backfill: split existing legal_name (single string) into first/last for rows with no legal_first_name yet.
  // Strategy: first word → legal_first_name, everything after the first space → legal_last_name.
  // Providers who have neither legal_name nor display_name retain empty strings (they must fill in via profile edit).
  await db.execute(sql`
    UPDATE provider_profiles
    SET
      legal_first_name = TRIM(SPLIT_PART(COALESCE(NULLIF(TRIM(legal_name), ''), display_name, ''), ' ', 1)),
      legal_last_name  = TRIM(SUBSTRING(COALESCE(NULLIF(TRIM(legal_name), ''), display_name, '') FROM POSITION(' ' IN COALESCE(NULLIF(TRIM(legal_name), ''), display_name, '')) + 1))
    WHERE legal_first_name = ''
      AND (COALESCE(NULLIF(TRIM(legal_name), ''), display_name, '') <> '')
  `);

  // Provider WhatsApp verification: the number a provider proved by sending a code from it.
  await db.execute(sql`ALTER TABLE provider_profiles ADD COLUMN IF NOT EXISTS whatsapp_verified_number text`);
  await db.execute(sql`ALTER TABLE provider_profiles ADD COLUMN IF NOT EXISTS whatsapp_verified_at timestamptz`);

  // Migration: provider identity snapshot columns on direct_invoices
  // Captured at finalization time so PDFs and records are stable even if the provider renames.
  await db.execute(sql`ALTER TABLE direct_invoices ADD COLUMN IF NOT EXISTS snapshot_company_name text`);
  await db.execute(sql`ALTER TABLE direct_invoices ADD COLUMN IF NOT EXISTS snapshot_legal_first_name text`);
  await db.execute(sql`ALTER TABLE direct_invoices ADD COLUMN IF NOT EXISTS snapshot_legal_last_name text`);
  // Provider invoice details (legal ids, address, bank, logo…) as printed at issue, so a later PDF
  // regeneration of an issued invoice prints the same details.
  await db.execute(sql`ALTER TABLE direct_invoices ADD COLUMN IF NOT EXISTS snapshot_invoice_details_json text`);
  // One invoice number per provider among invoices that are not cancelled (Michael, 16 Nov 2026):
  // before the per-provider counter, a cancelled invoice's number was sometimes reused by a later
  // invoice (2 such pairs in production). Those stay as issued. New numbers never repeat any number,
  // cancelled or not (allocateDirectInvoiceNumber); this index is the guard behind that.
  // An index of this name from the first version (without the cancelled exception) is replaced.
  // Created only when no duplicates exist among non-cancelled invoices; otherwise logged.
  await db.execute(sql`
    DO $$
    BEGIN
      IF EXISTS (
        SELECT 1 FROM pg_indexes
        WHERE indexname = 'direct_invoices_provider_number_unique' AND indexdef NOT LIKE '%cancelled%'
      ) THEN
        DROP INDEX direct_invoices_provider_number_unique;
      END IF;
      IF NOT EXISTS (
        SELECT 1 FROM direct_invoices WHERE invoice_number IS NOT NULL AND status <> 'cancelled'
        GROUP BY provider_id, invoice_number HAVING count(*) > 1
      ) THEN
        CREATE UNIQUE INDEX IF NOT EXISTS direct_invoices_provider_number_unique
          ON direct_invoices (provider_id, invoice_number) WHERE invoice_number IS NOT NULL AND status <> 'cancelled';
      ELSE
        RAISE NOTICE 'direct_invoices has duplicate invoice numbers per provider; unique index not created';
      END IF;
    END $$;
  `);
  // RAISE NOTICE does not reach the app logs: say it there too, so a missing index gets noticed.
  const dupNumbers = await db.execute(sql`
    SELECT count(*)::int AS n FROM (
      SELECT 1 FROM direct_invoices WHERE invoice_number IS NOT NULL AND status <> 'cancelled'
      GROUP BY provider_id, invoice_number HAVING count(*) > 1
    ) d
  `);
  const dupCount = Number((dupNumbers.rows[0] as { n?: number } | undefined)?.n ?? 0);
  if (dupCount > 0) {
    logger.warn({ duplicateInvoiceNumbers: dupCount },
      "direct_invoices: some providers have duplicate invoice numbers; the unique index was not created. Resolve them, then restart.");
  }

  // Migration: Labour price change request workflow
  // Adds two columns on direct_assignments and a new tracking table.
  await db.execute(sql`ALTER TABLE direct_assignments ADD COLUMN IF NOT EXISTS original_labour_price real`);
  await db.execute(sql`ALTER TABLE direct_assignments ADD COLUMN IF NOT EXISTS approved_labour_price real`);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS direct_labour_price_requests (
      id text PRIMARY KEY,
      assignment_id text NOT NULL REFERENCES direct_assignments(id),
      requested_by_provider_id text NOT NULL REFERENCES provider_profiles(id),
      status text NOT NULL DEFAULT 'pending',
      current_labour_price real NOT NULL,
      additional_amount real NOT NULL,
      proposed_total real NOT NULL,
      reason text NOT NULL,
      extra_work_description text NOT NULL,
      media_json text NOT NULL DEFAULT '[]',
      admin_notes text,
      resolved_by_admin_email text,
      resolved_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS dlpr_assignment_id_idx ON direct_labour_price_requests(assignment_id)`);
  await db.execute(sql`CREATE INDEX IF NOT EXISTS dlpr_provider_id_idx ON direct_labour_price_requests(requested_by_provider_id)`);
  // Enforce at most one pending request per assignment at the DB level so concurrent
  // inserts are rejected without relying on application-level read-then-insert checks.
  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS dlpr_one_pending_per_assignment_idx
    ON direct_labour_price_requests(assignment_id)
    WHERE status = 'pending'
  `);

  // Migration: Rename estimated_budget → labour_price on direct_assignments
  // The field represents the labour amount the organisation offers to pay — not a project budget.
  // For existing rows: rename the column if it still exists under the old name.
  // For fresh installs: the CREATE TABLE above already uses labour_price.
  try {
    const col = await db.execute(sql`
      SELECT column_name FROM information_schema.columns
      WHERE table_name = 'direct_assignments' AND column_name = 'estimated_budget'
      LIMIT 1
    `);
    if ((col.rows ?? []).length > 0) {
      await db.execute(sql`ALTER TABLE direct_assignments RENAME COLUMN estimated_budget TO labour_price`);
      logger.info("Schema migration applied: direct_assignments.estimated_budget → labour_price");
    }
  } catch (err) {
    logger.warn({ err }, "direct_assignments labour_price rename migration failed (may already be applied)");
  }

  // Migration: invoice_type column on direct_invoices
  // Differentiates General Maintenance invoices from Air Conditioning invoices.
  // For fresh installs: the CREATE TABLE IF NOT EXISTS above uses DEFAULT 'general_maintenance'.
  // For existing deployments: add the column if absent and backfill all pre-existing rows.
  await db.execute(sql`
    ALTER TABLE direct_invoices
    ADD COLUMN IF NOT EXISTS invoice_type text NOT NULL DEFAULT 'general_maintenance'
  `);
  // Backfill any rows that retained the empty-string default from a partial prior migration attempt.
  await db.execute(sql`
    UPDATE direct_invoices SET invoice_type = 'general_maintenance'
    WHERE invoice_type IS NULL OR invoice_type = ''
  `);
  logger.info("Schema migration applied: direct_invoices.invoice_type column");

  // Migration: retain exact selected invoice period boundaries. Existing invoices
  // remain untouched; their review page falls back to their YYYY-MM billing label.
  await db.execute(sql`ALTER TABLE direct_invoices ADD COLUMN IF NOT EXISTS period_start_date text`);
  await db.execute(sql`ALTER TABLE direct_invoices ADD COLUMN IF NOT EXISTS period_end_date text`);
  logger.info("Schema migration applied: direct_invoices period boundary columns");

  // Finalization generates PDFs and prepares proof media, which can take longer
  // than a mobile browser keeps a request open. Persist the attempt so a
  // refreshed page can report the real result and recover an interrupted run.
  await db.execute(sql`
    ALTER TABLE direct_invoices
      ADD COLUMN IF NOT EXISTS finalization_started_at timestamptz,
      ADD COLUMN IF NOT EXISTS finalization_attempt_id text,
      ADD COLUMN IF NOT EXISTS finalization_pdf_storage_keys_json text,
      ADD COLUMN IF NOT EXISTS finalization_error text
  `);
  logger.info("Schema migration applied: direct_invoices finalization lifecycle columns");

  // Migration: direct_job_receipts table
  // Receipt images and PDFs uploaded by providers for Hasi Direct jobs.
  // invoiceId is set at invoice finalization to lock receipts from deletion.
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS direct_job_receipts (
      id text PRIMARY KEY,
      assignment_id text NOT NULL REFERENCES direct_assignments(id),
      invoice_id text REFERENCES direct_invoices(id),
      supplier text,
      receipt_date text,
      amount_local real,
      currency text,
      description text,
      storage_key text NOT NULL,
      mime_type text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT NOW(),
      updated_at timestamptz NOT NULL DEFAULT NOW()
    )
  `);
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS direct_job_receipts_assignment_id_idx
    ON direct_job_receipts(assignment_id)
  `);
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS direct_job_receipts_invoice_id_idx
    ON direct_job_receipts(invoice_id)
  `);
  logger.info("Schema migration applied: direct_job_receipts table");

  // Migration: Appointment scheduling columns
  await db.execute(sql`ALTER TABLE jobs ADD COLUMN IF NOT EXISTS proposed_appointment_at timestamptz`);
  await db.execute(sql`ALTER TABLE jobs ADD COLUMN IF NOT EXISTS appointment_window_end_at timestamptz`);
  await db.execute(sql`ALTER TABLE jobs ADD COLUMN IF NOT EXISTS appointment_confirmed_at timestamptz`);
  await db.execute(sql`ALTER TABLE jobs ADD COLUMN IF NOT EXISTS appointment_change_requested_at timestamptz`);
  await db.execute(sql`ALTER TABLE jobs ADD COLUMN IF NOT EXISTS appointment_notes text`);
  await db.execute(sql`ALTER TABLE jobs ADD COLUMN IF NOT EXISTS appointment_reminder_sent_at timestamptz`);
  logger.info("Schema migration applied: appointment scheduling columns");

  // Migration: AC-specific fields on customer_requests and direct_assignments
  await db.execute(sql`ALTER TABLE customer_requests ADD COLUMN IF NOT EXISTS num_ac_units integer`);
  await db.execute(sql`ALTER TABLE customer_requests ADD COLUMN IF NOT EXISTS ac_details text`);
  await db.execute(sql`ALTER TABLE direct_assignments ADD COLUMN IF NOT EXISTS num_ac_units integer`);
  await db.execute(sql`ALTER TABLE direct_assignments ADD COLUMN IF NOT EXISTS ac_details text`);
  logger.info("Schema migration applied: AC-specific columns on customer_requests and direct_assignments");

  // Migration: Dual conversations (conversation_side) + notification_level + conversation_mutes
  // conversation_side: 'customer' | 'provider' — which party (other than HASI) the conversation is with.
  // All pre-existing conversations are Provider↔HASI, so they default to 'provider'.
  await db.execute(sql`
    ALTER TABLE job_conversations
    ADD COLUMN IF NOT EXISTS conversation_side text NOT NULL DEFAULT 'provider'
  `);
  // Backfill: ensure all existing rows have the correct value (handles any rows from prior partial migrations)
  await db.execute(sql`
    UPDATE job_conversations
    SET conversation_side = 'provider'
    WHERE conversation_side IS NULL OR conversation_side = ''
  `);
  // Unique index: at most one active Customer↔HASI conversation per marketplace request
  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS job_conversations_active_customer_request_idx
    ON job_conversations(request_id)
    WHERE conversation_side = 'customer' AND request_id IS NOT NULL AND conversation_status <> 'cancelled'
  `);

  // notification_level on job_messages: 'silent' | 'normal' | 'critical'
  // Defaults to 'normal' (appropriate for human messages).
  // System events use 'silent'; critical actions (approvals, cancellations) use 'critical'.
  await db.execute(sql`
    ALTER TABLE job_messages
    ADD COLUMN IF NOT EXISTS notification_level text NOT NULL DEFAULT 'normal'
  `);
  // Backfill existing system messages to 'silent'
  await db.execute(sql`
    UPDATE job_messages SET notification_level = 'silent'
    WHERE message_type = 'system' AND notification_level = 'normal'
  `);

  // conversation_mutes: per-participant notification muting
  // muted_until = NULL means indefinitely muted; 'critical' events still notify when muted.
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS conversation_mutes (
      id text PRIMARY KEY,
      conversation_id text NOT NULL REFERENCES job_conversations(id) ON DELETE CASCADE,
      participant_id text NOT NULL REFERENCES job_conversation_participants(id) ON DELETE CASCADE,
      muted_until timestamptz,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS conversation_mutes_conversation_participant_idx
    ON conversation_mutes(conversation_id, participant_id)
  `);
  logger.info("Schema migration applied: conversation_side, notification_level, conversation_mutes");

  // Migration: voice message support — duration_seconds on job_message_attachments
  await db.execute(sql`
    ALTER TABLE job_message_attachments
    ADD COLUMN IF NOT EXISTS duration_seconds integer
  `);
  logger.info("Schema migration applied: duration_seconds on job_message_attachments");

  // Migration: org submission fields on direct_assignments
  // submitted_by_org_user_id — the org account that submitted the assignment via the portal
  await db.execute(sql`ALTER TABLE direct_assignments ADD COLUMN IF NOT EXISTS submitted_by_org_user_id text REFERENCES org_accounts(id) ON DELETE SET NULL`);
  logger.info("Schema migration applied: submitted_by_org_user_id on direct_assignments");

  // ── Seed: Lucha property directory ───────────────────────────────────────────
  // Idempotent: only runs when the table is completely empty.
  // Access codes are AES-256-GCM encrypted via encryptCredential() before storage.
  // Source: Property_Codes spreadsheet (imported 2026-08-08).
  const [{ total: luchaCount }] = await db.select({ total: count() }).from(luchaPropertiesTable);
  if (luchaCount === 0) {
    const PROPERTIES: Array<{ name: string; address: string; mapLink: string | null; accessCode: string }> = [
      { name: "Washington A",           address: "Washington 11, Noord, Aruba",          mapLink: "https://maps.app.goo.gl/gDwuWi4fhhv4VHje7",                            accessCode: "KeyBox 1# 1031" },
      { name: "Washington B",           address: "Washington 11, Noord, Aruba",          mapLink: "https://maps.app.goo.gl/gDwuWi4fhhv4VHje7",                            accessCode: "KeyBox 1# 3110" },
      { name: "Luxury Villa",           address: "94-F Noord Aruba",                     mapLink: "https://maps.app.goo.gl/mMZ1JoYuaTeDU4138",                            accessCode: "KeyBox 1# 2142" },
      { name: "Palm Beach 496",         address: "Palm Beach 496, Noord, Aruba",         mapLink: "https://maps.app.goo.gl/1m581mZu7UcMniKX8",                            accessCode: "House alarm # 1665\nKeyBox 1# 3110\nKeyBox 2# 1665" },
      { name: "Cadushi Cove",           address: "129C, Piedra Plat, Aruba",             mapLink: "https://maps.app.goo.gl/N3VfifaPFktCnZQXA",                            accessCode: "KeyBox 1# 1031" },
      { name: "Salina Cerca 1",         address: "Selina Cerca 22J, Noord, Aruba",       mapLink: "https://maps.app.goo.gl/9q85TdRwwPzHXNQU7",                            accessCode: "KeyBox 1# 3323" },
      { name: "Salina Cerca 2",         address: "Selina Cerca 22J, Noord, Aruba",       mapLink: "https://maps.app.goo.gl/9q85TdRwwPzHXNQU7",                            accessCode: "KeyBox 1# 3233" },
      { name: "Salina Cerca 3",         address: "Selina Cerca 22J, Noord, Aruba",       mapLink: "https://maps.app.goo.gl/9q85TdRwwPzHXNQU7",                            accessCode: "KeyBox 1# 4400" },
      { name: "Salina Cerca 4",         address: "Selina Cerca 22J, Noord, Aruba",       mapLink: "https://maps.app.goo.gl/9q85TdRwwPzHXNQU7",                            accessCode: "Keybox 1# 3305" },
      { name: "Salina Cerca Main House",address: "Selina Cerca 22J, Noord, Aruba",       mapLink: "https://maps.app.goo.gl/9q85TdRwwPzHXNQU7",                            accessCode: "KeyBox 1# 4602" },
      { name: "51 Washington",          address: "Washington 51, Noord, Aruba",          mapLink: "https://maps.app.goo.gl/GEMNEUeAVwaJvUh59",                            accessCode: "KeyBox 1# 3110\nKeyPad # 1665 bell icon / Keybox code 1665" },
      { name: "Villa Amara",            address: "36G Westpunt, Noord, Aruba",           mapLink: "https://maps.app.goo.gl/YZwiVLoMJz3umXfbA",                            accessCode: "KeyBox 1# 1031" },
      { name: "Villa Sol Y Luna",       address: "23 Safir, Noord, Aruba",               mapLink: "https://maps.app.goo.gl/Koicun1teqR78ZS67",                            accessCode: "KeyBox 1# 1031" },
      { name: "Villa Camila",           address: "Esmeralda 120A, Noord, Aruba",         mapLink: "https://maps.app.goo.gl/GUKYJtsUVLXA9LCs6",                            accessCode: "Keybox code: 3110" },
      { name: "Babijn",                 address: "21-i Babijn, Aruba",                   mapLink: "https://maps.app.goo.gl/qF3pFKWHL5FMBKj66",                            accessCode: "Keybox 1665" },
      { name: "Kudawecha 53 — Apt 1",   address: "Kudawecha 53, Aruba",                  mapLink: "https://maps.app.goo.gl/HimoadHT3XPfcFdQA",                            accessCode: "Apt 1: 1664" },
      { name: "Kudawecha 53 — Apt 2",   address: "Kudawecha 53, Aruba",                  mapLink: "https://maps.app.goo.gl/HimoadHT3XPfcFdQA",                            accessCode: "Apt 2: 1665" },
      { name: "Kudawecha 53 — Apt 3",   address: "Kudawecha 53, Aruba",                  mapLink: "https://maps.app.goo.gl/HimoadHT3XPfcFdQA",                            accessCode: "Apt 3: 1666" },
      { name: "Kudawecha 53 — House",   address: "Kudawecha 53, Aruba",                  mapLink: "https://maps.app.goo.gl/HimoadHT3XPfcFdQA",                            accessCode: "Apt House: 1667" },
      { name: "Villa Tisora",           address: "Boulevard 532, Aruba",                 mapLink: "https://maps.app.goo.gl/YcVuNXFpdD6nDBRS7",                            accessCode: "Front Door: Home button + 5294\nLower Apartment: Home button + 2891 (When exiting, press the lock button.)\nUpper Apartment: Home button + 2023" },
      { name: "Gold Coast 79",          address: "Diamente 300, Apt 79, Noord, Aruba",  mapLink: "https://maps.app.goo.gl/RxHLeebyGKxhmtfZ9",                            accessCode: "Keybox 1031" },
      { name: "Mesa Vista 17",          address: "Tierra Del Sol, Aruba",                mapLink: "https://maps.app.goo.gl/7gmcm2chbMHcBtbX7",                            accessCode: "Front gate 1665\nApartments & House 1665" },
      { name: "Good Vibes Condo",       address: "Gold Coast 229 M, Aruba",              mapLink: "https://maps.app.goo.gl/quVdv3i8yhU7aBR98",                            accessCode: "Front door 1665" },
      { name: "Shoco Verde",            address: "Gold Coast 229 P, Aruba",              mapLink: "https://maps.app.goo.gl/quVdv3i8yhU7aBR98",                            accessCode: "Front door 2572" },
      { name: "Villa Kamay Hills",      address: "Kamay 77, Aruba",                      mapLink: "https://maps.app.goo.gl/82QJwkcECCQfJnpY9",                            accessCode: "Lockbox 3110" },
      { name: "Cas MaDidi",             address: "Jan Flemming 37, Aruba",               mapLink: "https://maps.app.goo.gl/mGrd2LJ4ybi8cSkS9",                            accessCode: "Lockbox 3701 — Press remote to deactivate alarm" },
      { name: "Sabana Liber",           address: "Sabana Liber 382, Aruba",              mapLink: "https://maps.app.goo.gl/3tQjNqZLvMPn2gQH6",                            accessCode: "Lockbox 1773" },
      { name: "Savaneta 222",           address: "Savaneta 222, Aruba",                  mapLink: "https://maps.app.goo.gl/A5KiQeuEzXdK7vRj6",                            accessCode: "Lockbox 4958" },
      { name: "The Tides",              address: "Caya Ritmo 7, Aruba",                  mapLink: "https://maps.app.goo.gl/cJq4DRkYxZpE9HQs8",                            accessCode: "Lockbox 1642" },
      { name: "Bakval 7B",              address: "Bakval 7B, Aruba",                     mapLink: "https://maps.app.goo.gl/nocF5rbpaLcWTTRz8",                            accessCode: "" },
      { name: "Papaya 6-O",             address: "Papaya 6-O, Aruba",                    mapLink: "https://maps.app.goo.gl/hxtrUQytN1MZBvg17",                            accessCode: "Lockbox 1213 — code for septic/storage: 166" },
      { name: "Palm Beach 224",         address: "Palm Beach 224, Aruba",                mapLink: "https://maps.app.goo.gl/3uZLc5ML6m9o4N3s7",                            accessCode: "Lockbox Code 1665" },
      { name: "Kamay 92",               address: "Kamay 92, Aruba",                      mapLink: "https://maps.app.goo.gl/2GYMUoJAQ5PSXLs89",                            accessCode: "Lockbox 1010" },
      { name: "Safir 43",               address: "Safir 43, Aruba",                      mapLink: "https://maps.app.goo.gl/PvafRrPL5PKJ1y7p7",                            accessCode: "Press C first then 6280 (Black Lion door)" },
      { name: "Washington 54J",         address: "Washington 54J, Aruba",                mapLink: "https://maps.app.goo.gl/o9YHmojWh5NR4Vhh6",                            accessCode: "Employee Code 1577 / Guest Code 9522" },
      { name: "Gold Coast 189-B",       address: "Gold Coast 189-B, Aruba",              mapLink: "https://maps.app.goo.gl/Z9X2hfuxun2FKHZw5",                            accessCode: "Lockbox 1212 / Gate code (employee only): 1337 — put key back" },
      { name: "Villa Trankilo",         address: "Sero Janchi 48K, Aruba",               mapLink: "https://maps.app.goo.gl/hoDjy2yWDptNpHRm8",                            accessCode: "Lockbox code: 1665" },
    ];

    for (const prop of PROPERTIES) {
      const propertyId = randomUUID();
      await db.insert(luchaPropertiesTable).values({
        id: propertyId,
        name: prop.name,
        address: prop.address,
        mapLink: prop.mapLink,
        accessInstructions: null,
        notes: null,
        isActive: true,
        createdBy: "system-seed",
      });
      await db.insert(luchaPropertyCredentialsTable).values({
        id: randomUUID(),
        propertyId,
        smartLockCode: null,
        keyboxCode: null,
        alarmCode: null,
        sensitiveNotes: encryptCredential(prop.accessCode || null),
        updatedBy: "system-seed",
      });
    }
    logger.info(`Seeded ${PROPERTIES.length} Lucha properties`);
  }

  // Data fix: merge "Safir 43 — Unit A" → "Safir 43" and remove "Safir 43 — Unit B"
  await db.execute(sql`UPDATE lucha_properties SET name = 'Safir 43' WHERE name = 'Safir 43 \u2014 Unit A'`);
  await db.execute(sql`
    DELETE FROM lucha_property_credentials
    WHERE property_id IN (
      SELECT id FROM lucha_properties
      WHERE name = 'Safir 43 \u2014 Unit B'
        AND NOT EXISTS (
          SELECT 1 FROM direct_assignments WHERE lucha_property_id = lucha_properties.id
        )
    )
  `);
  await db.execute(sql`
    DELETE FROM lucha_properties
    WHERE name = 'Safir 43 \u2014 Unit B'
      AND NOT EXISTS (
        SELECT 1 FROM direct_assignments WHERE lucha_property_id = lucha_properties.id
      )
  `);
}


// ── Category merge (17 Nov 2026): nine public categories, seven Hasi Direct job types ──────────
// See lib/serviceCategories.ts for the lists and which category took over which.

const CATEGORY_LISTS_MARKER = "migration_categories_9";
const FEE_RULE_MOVED = "category_merge_fee_rule_moved";

/**
 * One time (marker row in audit_logs, like the other one-time migrations): the nine public categories
 * and seven Direct job types get their new names and order, and the merged ones are switched off.
 * After that an admin's own edits on the categories page are left alone. Returns true when it ran.
 */
export async function applyCategoryLists(): Promise<boolean> {
  const done = await pool.query("SELECT 1 FROM audit_logs WHERE action = $1 LIMIT 1", [CATEGORY_LISTS_MARKER]);
  if (done.rowCount) return false;
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const [table, active, merges, seed] of [
      ["service_categories", PUBLIC_CATEGORIES, PUBLIC_CATEGORY_MERGES, SERVICE_CATEGORY_SEED],
      ["direct_categories", DIRECT_LIST, DIRECT_CATEGORY_MERGES, DIRECT_CATEGORY_SEED],
    ] as const) {
      for (const c of active) {
        await client.query(
          `INSERT INTO ${table} (id, name, name_es, slug, sort_order, is_active) VALUES ($1, $2, $3, $4, $5, true)
           ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, name_es = EXCLUDED.name_es, sort_order = EXCLUDED.sort_order, is_active = true`,
          [c.id, c.name, c.nameEs, c.slug, c.sortOrder],
        );
      }
      for (const id of Object.keys(merges)) {
        const sortOrder = seed.find((c) => c.id === id)?.sortOrder ?? 100;
        await client.query(`UPDATE ${table} SET is_active = false, sort_order = $2 WHERE id = $1`, [id, sortOrder]);
      }
    }
    await client.query(
      `INSERT INTO audit_logs (id, actor, actor_role, action, entity_type, entity_id, description)
       VALUES (md5($1), 'system', 'system', $1, 'migration', NULL, $2) ON CONFLICT (id) DO NOTHING`,
      [CATEGORY_LISTS_MARKER, "Service categories reduced to nine (public) and seven (Hasi Direct); the merged ones switched off (one time)"],
    );
    await client.query("COMMIT");
    logger.info("Category lists applied: nine public categories, seven Hasi Direct job types");
    return true;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export type FeeRuleMergeNote = {
  ruleId: string; providerId: string; clientOrgId: string | null; name: string | null; percentage: number;
  isActive: boolean; from: string; to: string; reason?: string;
};
export type CategoryMergeReport = {
  /** Rows moved per table.column. */
  moved: Record<string, number>;
  /** provider_services rows that duplicated a link the provider already had (removed). */
  providerLinksDeduped: number;
  /** Fee rules moved to the surviving category (nothing else changed on them). */
  feeRulesMoved: FeeRuleMergeNote[];
  /** Fee rules left on the merged (inactive) category because moving them would give two rules for the same slot. */
  feeRuleConflicts: FeeRuleMergeNote[];
  /** Direct jobs left on a merged category so their fee rule stays exactly the one they had. */
  assignmentsKept: Array<{ id: string; assignmentNumber: string; categoryId: string }>;
};

/**
 * Moves every reference of a merged category to the category that took it over. Runs on every
 * start and is idempotent; only merged categories that are switched off are moved (an admin who
 * switches one back on keeps it). Nothing is deleted except provider_services rows that would
 * duplicate a link the provider already has.
 *
 * Money safety (provider_fee_rules): a fee rule is chosen for a Direct job by provider + organization
 * + the job's category (newest first), and the same rules pre-select the provider for new jobs of an
 * organization + category. So a merged category's rule moves only when the surviving category has no
 * rule at all for that organization and it is the only merged rule heading there: then new jobs in
 * the surviving category find no different rule than before for anything that already existed there.
 * Otherwise it stays on the merged (inactive) category, is logged and reported as a conflict for
 * Michael, and the Direct jobs it could apply to stay on the merged category too, so no job's fee
 * changes. Fee amounts, percentages and fee entries are never touched.
 */
export async function mergeCategoryReferences(plan: { publicMerges?: Record<string, string>; directMerges?: Record<string, string> } = {}): Promise<CategoryMergeReport> {
  const publicMerges = plan.publicMerges ?? PUBLIC_CATEGORY_MERGES;
  const directMerges = plan.directMerges ?? DIRECT_CATEGORY_MERGES;
  const report: CategoryMergeReport = { moved: {}, providerLinksDeduped: 0, feeRulesMoved: [], feeRuleConflicts: [], assignmentsKept: [] };
  const add = (key: string, n: number | null) => { if (n) report.moved[key] = (report.moved[key] ?? 0) + n; };

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Only merged categories that are switched off, and only into a category that exists.
    const inactive = async (table: string, merges: Record<string, string>) => {
      const ids = Object.keys(merges);
      if (!ids.length) return new Map<string, string>();
      const r = await client.query<{ id: string }>(
        `SELECT m.id FROM ${table} m WHERE m.id = ANY($1) AND m.is_active = false`, [ids]);
      const targets = await client.query<{ id: string }>(`SELECT id FROM ${table} WHERE id = ANY($1)`, [[...new Set(Object.values(merges))]]);
      const exists = new Set(targets.rows.map((x) => x.id));
      return new Map(r.rows.filter((x) => exists.has(merges[x.id]!)).map((x) => [x.id, merges[x.id]!]));
    };
    const pub = await inactive("service_categories", publicMerges);
    const dir = await inactive("direct_categories", directMerges);
    const pubIds = [...pub.keys()];

    // 1. Fee rules.
    if (pubIds.length) {
      const rules = await client.query<{ id: string; provider_id: string; client_org_id: string | null; category_id: string; name: string | null; percentage: number; is_active: boolean }>(
        `SELECT id, provider_id, client_org_id, category_id, name, percentage, is_active FROM provider_fee_rules
         WHERE category_id = ANY($1) ORDER BY created_at, id`, [pubIds]);
      const groups = new Map<string, typeof rules.rows>();
      for (const r of rules.rows) {
        const key = `${r.client_org_id ?? ""}\u0000${pub.get(r.category_id)}`;
        groups.set(key, [...(groups.get(key) ?? []), r]);
      }
      for (const group of groups.values()) {
        const to = pub.get(group[0]!.category_id)!;
        const existing = await client.query<{ id: string }>(
          "SELECT id FROM provider_fee_rules WHERE category_id = $1 AND client_org_id IS NOT DISTINCT FROM $2", [to, group[0]!.client_org_id]);
        const note = (r: typeof group[number], reason?: string): FeeRuleMergeNote => ({
          ruleId: r.id, providerId: r.provider_id, clientOrgId: r.client_org_id, name: r.name, percentage: Number(r.percentage),
          isActive: r.is_active, from: r.category_id, to, ...(reason ? { reason } : {}),
        });
        if (existing.rowCount === 0 && group.length === 1) {
          const r = group[0]!;
          await client.query("UPDATE provider_fee_rules SET category_id = $2, updated_at = now() WHERE id = $1", [r.id, to]);
          await client.query(
            `INSERT INTO audit_logs (id, actor, actor_role, action, entity_type, entity_id, description, metadata)
             VALUES ($1, 'system', 'system', $2, 'provider_fee_rule', $3, $4, $5)`,
            [randomUUID(), FEE_RULE_MOVED, r.id, `Fee rule moved from merged category ${r.category_id} to ${to} (amounts unchanged)`, JSON.stringify({ from: r.category_id, to })],
          );
          report.feeRulesMoved.push(note(r));
        } else {
          const reason = existing.rowCount
            ? `the organization already has ${existing.rowCount} fee rule(s) on ${to} (${existing.rows.map((x) => x.id).join(", ")})`
            : `${group.length} merged fee rules would land on ${to} for the same organization`;
          for (const r of group) report.feeRuleConflicts.push(note(r, reason));
        }
      }
      if (report.feeRuleConflicts.length) {
        logger.warn({ conflicts: report.feeRuleConflicts },
          `Category merge: ${report.feeRuleConflicts.length} fee rule(s) left on their merged (inactive) category; Michael decides which rule applies`);
      }
      add("provider_fee_rules.category_id", report.feeRulesMoved.length);
    }

    // Rules moved by this migration (now or on an earlier start), per merged category.
    const movedLog = await client.query<{ entity_id: string; metadata: string | null }>(
      "SELECT entity_id, metadata FROM audit_logs WHERE action = $1", [FEE_RULE_MOVED]);
    const movedFrom = new Map<string, string[]>();
    for (const row of movedLog.rows) {
      try {
        const m = JSON.parse(row.metadata ?? "{}") as { from?: string };
        if (m.from) movedFrom.set(m.from, [...(movedFrom.get(m.from) ?? []), row.entity_id]);
      } catch { /* not ours */ }
    }

    for (const [from, to] of pub) {
      // 2. Direct jobs (public category column). A job stays when a rule that could apply to it is
      // still on the merged category, or when the surviving category has a rule for it that it did
      // not have before (so the rule found at approval is exactly the one it had).
      const kept = await client.query<{ id: string; assignment_number: string }>(
        `SELECT a.id, a.assignment_number FROM direct_assignments a WHERE a.category_id = $1 AND (
           EXISTS (SELECT 1 FROM provider_fee_rules r WHERE r.category_id = $1 AND r.client_org_id = a.client_org_id
                   AND (a.assigned_provider_id IS NULL OR r.provider_id = a.assigned_provider_id))
           OR EXISTS (SELECT 1 FROM provider_fee_rules r WHERE r.category_id = $2 AND r.client_org_id = a.client_org_id
                   AND (a.assigned_provider_id IS NULL OR r.provider_id = a.assigned_provider_id) AND NOT (r.id = ANY($3))))`,
        [from, to, movedFrom.get(from) ?? []]);
      for (const k of kept.rows) report.assignmentsKept.push({ id: k.id, assignmentNumber: k.assignment_number, categoryId: from });
      add("direct_assignments.category_id", (await client.query(
        "UPDATE direct_assignments SET category_id = $2 WHERE category_id = $1 AND NOT (id = ANY($3))",
        [from, to, kept.rows.map((k) => k.id)])).rowCount);

      // 3. Public requests (their fee comes from the pricing tiers, not the category).
      add("customer_requests.category_id", (await client.query("UPDATE customer_requests SET category_id = $2 WHERE category_id = $1", [from, to])).rowCount);
      // 4. Subcategories go with their category, so a request's subcategory still belongs to its category.
      add("service_subcategories.category_id", (await client.query("UPDATE service_subcategories SET category_id = $2 WHERE category_id = $1", [from, to])).rowCount);
      // 5. Hostfully review suggestions.
      add("hostfully_reviews.suggested_category_id", (await client.query("UPDATE hostfully_reviews SET suggested_category_id = $2 WHERE suggested_category_id = $1", [from, to])).rowCount);
    }

    // 6. Provider service links: one link per provider and category.
    for (const to of new Set(pub.values())) {
      const froms = pubIds.filter((id) => pub.get(id) === to);
      const dupOfTarget = await client.query(
        `DELETE FROM provider_services m WHERE m.category_id = ANY($1)
         AND EXISTS (SELECT 1 FROM provider_services o WHERE o.provider_id = m.provider_id AND o.category_id = $2)`, [froms, to]);
      const dupOfEachOther = await client.query(
        `DELETE FROM provider_services m WHERE m.category_id = ANY($1)
         AND EXISTS (SELECT 1 FROM provider_services o WHERE o.provider_id = m.provider_id AND o.category_id = ANY($1) AND o.id < m.id)`, [froms]);
      report.providerLinksDeduped += (dupOfTarget.rowCount ?? 0) + (dupOfEachOther.rowCount ?? 0);
      add("provider_services.category_id", (await client.query("UPDATE provider_services SET category_id = $2 WHERE category_id = ANY($1)", [froms, to])).rowCount);
    }

    // 7. WhatsApp intake drafts still holding a merged category.
    const waTable = await client.query<{ t: string | null }>("SELECT to_regclass('public.wa_contacts')::text AS t");
    if (pubIds.length && waTable.rows[0]?.t) {
      const drafts = await client.query<{ wa_id: string; language: string | null; state: { data?: Record<string, unknown> } }>(
        "SELECT wa_id, language, state FROM wa_contacts WHERE state->'data'->>'categoryId' = ANY($1)", [pubIds]);
      for (const d of drafts.rows) {
        const to = pub.get(String(d.state.data?.["categoryId"]))!;
        const [cat] = (await client.query<{ name: string; name_es: string }>("SELECT name, name_es FROM service_categories WHERE id = $1", [to])).rows;
        const data = { ...(d.state.data ?? {}), categoryId: to, categoryName: categoryShortName(asLang(d.language), to, cat?.name ?? "", cat?.name_es ?? "") };
        await client.query("UPDATE wa_contacts SET state = $2::jsonb WHERE wa_id = $1", [d.wa_id, JSON.stringify({ ...d.state, data })]);
      }
      add("wa_contacts.state.data.categoryId", drafts.rowCount);
    }

    // 8. Hasi Direct job types.
    for (const [from, to] of dir) {
      add("direct_assignments.direct_category_id", (await client.query("UPDATE direct_assignments SET direct_category_id = $2 WHERE direct_category_id = $1", [from, to])).rowCount);
    }

    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  if (Object.keys(report.moved).length || report.providerLinksDeduped) {
    logger.info({ moved: report.moved, deduped: report.providerLinksDeduped, feeRulesMoved: report.feeRulesMoved }, "Category merge: references moved to the surviving categories");
  }
  if (report.assignmentsKept.length) {
    logger.warn({ kept: report.assignmentsKept }, `Category merge: ${report.assignmentsKept.length} Direct job(s) kept on a merged category so their fee rule does not change`);
  }
  return report;
}

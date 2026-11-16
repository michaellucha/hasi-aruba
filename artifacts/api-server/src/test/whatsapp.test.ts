/**
 * All WhatsApp channel tests, in one file so they run one after another: they share the
 * front door's delivery queue in the database, and two files in parallel would deliver each
 * other's messages. Suites live in ./whatsapp/*.suite.ts; the harness is ./whatsapp/harness.ts.
 */
import { beforeAll, afterAll } from "vitest";
import { pool } from "@workspace/db";
import { startHarness, stopHarness } from "./whatsapp/harness.js";

beforeAll(startHarness);
afterAll(async () => {
  await stopHarness();
  await pool.end();
});

import "./whatsapp/intake.suite.js";
import "./whatsapp/provider.suite.js";
import "./whatsapp/quotes.suite.js";
import "./whatsapp/chat.suite.js";
import "./whatsapp/jobs.suite.js";
import "./whatsapp/statements.suite.js";
import "./whatsapp/direct.suite.js";
import "./whatsapp/robustness.suite.js";
import "./whatsapp/inbound-retry.suite.js";
import "./whatsapp/provider-verify.suite.js";

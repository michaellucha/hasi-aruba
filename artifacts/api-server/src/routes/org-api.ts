/**
 * Lucha ↔ Hasi server API, Lucha → Hasi direction (`/api/v1/org`).
 * Contract: Shared\hasi-team\contract\hasi-lucha-v1.yaml. Every request needs the organization's API
 * key and an HMAC signature; every write an Idempotency-Key. Case, visit and staff endpoints are
 * added here package by package; until then every path answers 404 `not_found` after auth.
 */
import { Router } from "express";
import { orgApiError, orgIdempotency, requireOrgApi } from "../lib/orgApi";

const router = Router();
router.use(requireOrgApi(), orgIdempotency());

router.use((_req, res) => orgApiError(res, 404, "not_found", "No such endpoint."));

export default router;

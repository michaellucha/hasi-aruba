import { Router, type IRouter } from "express";
import healthRouter from "./health";
import authRouter from "./auth";
import authOrgRouter from "./auth-org";
import categoriesRouter from "./categories";
import areasRouter from "./areas";
import providersRouter from "./providers";
import requestsRouter from "./requests";
import providerRouter from "./provider";
import adminRouter from "./admin";
import adminDirectRouter from "./admin-direct";
import adminLuchaPropertiesRouter from "./admin-lucha-properties";
import providerDirectRouter from "./provider-direct";
import providerDirectQuickRouter from "./provider-direct-quick";
import pricingRouter from "./pricing";
import settingsRouter from "./settings";
import storageRouter from "./storage";
import notificationsRouter from "./notifications";
import hasiAssistRouter from "./hasi-assist";
import chatRouter from "./chat";
import customerRouter from "./customer";
import adminOrgUsersRouter from "./admin-org-users";
import orgPortalRouter from "./org-portal";
import proofRouter from "./proof";
import statementShareRouter from "./statement-share";
import adminHostfullyRouter from "./admin-hostfully";
import hostfullyWebhookRouter from "./hostfully-webhook";
import whatsappRouter from "./whatsapp";
import orgApiRouter from "./org-api";
import { requireAuth } from "../lib/auth";

const router: IRouter = Router();

router.use(healthRouter);
router.use("/auth", authRouter);
router.use("/auth/org", authOrgRouter);
router.use("/categories", categoriesRouter);
router.use("/areas", areasRouter);
router.use("/providers", providersRouter);
router.use("/requests", requestsRouter);
// Public quick-log session exchange — must precede the /provider router, whose
// blanket provider auth would otherwise reject this unauthenticated request.
router.use("/provider/direct/quick", providerDirectQuickRouter);
router.use("/provider", providerRouter);
router.use("/provider/direct", providerDirectRouter);
router.use("/admin", adminRouter);
router.use("/admin/direct", adminDirectRouter);
// Lucha property directory — admin/staff only (guard applied inline)
router.use("/admin/properties/lucha", requireAuth("admin", "staff"), adminLuchaPropertiesRouter);
router.use("/pricing", pricingRouter);
router.use("/settings", settingsRouter);
router.use(storageRouter);
router.use("/notifications", notificationsRouter);
router.use("/hasi-assist", hasiAssistRouter);
router.use("/jobs", chatRouter);
router.use("/customer", customerRouter);
router.use("/admin/org/users", adminOrgUsersRouter);
router.use("/admin/hostfully", adminHostfullyRouter);
router.use("/org", orgPortalRouter);
// Lucha ↔ Hasi server API (API key + HMAC signature; contract hasi-lucha-v1)
router.use("/v1/org", orgApiRouter);
router.use("/hostfully/webhook", hostfullyWebhookRouter);
// WhatsApp (shared Sync Technologies number): Meta webhook, front door, Hasi bot
router.use("/whatsapp", whatsappRouter);
// Public video proof page — no auth required
router.use("/proof", proofRouter);
router.use("/statements", statementShareRouter);

export default router;

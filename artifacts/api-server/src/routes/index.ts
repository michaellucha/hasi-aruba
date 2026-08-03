import { Router, type IRouter } from "express";
import healthRouter from "./health";
import authRouter from "./auth";
import categoriesRouter from "./categories";
import areasRouter from "./areas";
import providersRouter from "./providers";
import requestsRouter from "./requests";
import providerRouter from "./provider";
import adminRouter from "./admin";
import adminDirectRouter from "./admin-direct";
import providerDirectRouter from "./provider-direct";
import pricingRouter from "./pricing";
import settingsRouter from "./settings";
import storageRouter from "./storage";
import notificationsRouter from "./notifications";
import hasiAssistRouter from "./hasi-assist";
import chatRouter from "./chat";

const router: IRouter = Router();

router.use(healthRouter);
router.use("/auth", authRouter);
router.use("/categories", categoriesRouter);
router.use("/areas", areasRouter);
router.use("/providers", providersRouter);
router.use("/requests", requestsRouter);
router.use("/provider", providerRouter);
router.use("/provider/direct", providerDirectRouter);
router.use("/admin", adminRouter);
router.use("/admin/direct", adminDirectRouter);
router.use("/pricing", pricingRouter);
router.use("/settings", settingsRouter);
router.use(storageRouter);
router.use("/notifications", notificationsRouter);
router.use("/hasi-assist", hasiAssistRouter);
router.use("/jobs", chatRouter);

export default router;

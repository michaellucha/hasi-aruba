import { Router, type IRouter } from "express";
import healthRouter from "./health";
import authRouter from "./auth";
import categoriesRouter from "./categories";
import areasRouter from "./areas";
import providersRouter from "./providers";
import requestsRouter from "./requests";
import providerRouter from "./provider";
import adminRouter from "./admin";
import pricingRouter from "./pricing";
import settingsRouter from "./settings";
import storageRouter from "./storage";
import notificationsRouter from "./notifications";

const router: IRouter = Router();

router.use(healthRouter);
router.use("/auth", authRouter);
router.use("/categories", categoriesRouter);
router.use("/areas", areasRouter);
router.use("/providers", providersRouter);
router.use("/requests", requestsRouter);
router.use("/provider", providerRouter);
router.use("/admin", adminRouter);
router.use("/pricing", pricingRouter);
router.use("/settings", settingsRouter);
router.use(storageRouter);
router.use("/notifications", notificationsRouter);

export default router;

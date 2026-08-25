import { Router, type IRouter, type Request, type Response } from "express";
import { HealthCheckResponse } from "@workspace/api-zod";

const router: IRouter = Router();

function respondHealthy(_req: Request, res: Response) {
  const data = HealthCheckResponse.parse({ status: "ok" });
  res.json(data);
}

// The API artifact is mounted at /api. The platform probes that base path
// during startup, while external monitoring uses the explicit /api/healthz
// endpoint. Keep both routes available so a successful server is never
// marked unhealthy solely because its mount point returned 404.
router.get("/", respondHealthy);
router.get("/healthz", respondHealthy);

export default router;

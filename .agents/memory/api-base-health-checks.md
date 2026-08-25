---
name: API base health checks
description: Production health checks may probe the API artifact mount path in addition to its explicit health endpoint.
---

Keep the API base mount path (currently `/api`) returning a successful health response, alongside the explicit `/api/healthz` endpoint.

**Why:** In the multi-artifact production deployment, the platform probed the API artifact's base preview path. A 404 there caused the API service to be marked unhealthy and stopped routing API traffic, even though `/api/healthz` itself existed.

**How to apply:** When changing API routing or artifact paths, verify both the artifact mount path and the explicit health endpoint return HTTP 200 through the artifact proxy before publishing.
---
name: Admin invoice finalization fencing
description: Ownership and cleanup rules for asynchronous Direct admin invoice finalization.
---

Admin Direct invoice finalization must persist a unique attempt identifier when its draft lock is acquired. Every later state transition—stale recovery, uploaded-PDF tracking, failure, and financial commit—must be conditioned on that same identifier. Only tokenized admin attempts may be recovered by the admin detail route.

**Why:** PDF and object-storage work may outlive a browser request or server interruption. Status-only checks let an obsolete attempt commit after a newer retry, and must not affect the separate legacy provider finalizer.

**How to apply:** Keep live work bounded below the stale-recovery window, persist each successfully uploaded private PDF key for cleanup, clear the token/keys only under the owning attempt guard, and scope recovery away from null-token finalizations.
---
name: Mobile PDF downloads
description: Reliable browser-side PDF download behavior for authenticated admin file endpoints.
---

When downloading an authenticated PDF through `fetch()` and a temporary Blob URL, do not revoke the Blob URL immediately after triggering the anchor click. Keep it available briefly before cleanup.

**Why:** Android browsers, including Brave, may hand the file to their download manager asynchronously. Immediate URL revocation can interrupt that handoff even when the server returned a valid PDF successfully.

**How to apply:** For protected downloads that must use a bearer token, fetch the response, create a Blob URL, trigger a hidden anchor download, then revoke the URL on a short timeout. Preserve the server error message in the UI when the request itself fails.
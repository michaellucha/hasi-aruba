---
name: Notification system
description: In-app bell + push notification architecture, DB tables, wiring points, and VAPID setup
---

## DB tables (created via seed-startup.ts migrations)
- `notifications` — id, recipient_type, recipient_id, event_key (UNIQUE), title, body, link_path, is_read, created_at
- `push_subscriptions` — id, recipient_type, recipient_id, endpoint (UNIQUE), p256dh, auth, created_at
- Both use `CREATE TABLE IF NOT EXISTS` — safe to run multiple times.

## Core service
- `artifacts/api-server/src/lib/notify.ts` — `notify(opts)` and `notifyAdmin(opts)` helpers
- `notify()` is fire-and-forget (never throws) — always call with `.catch(() => {})`
- eventKey naming convention: `{type}:{entityId}:{event}` e.g. `response:abc123:selected`
- Push only fires if VAPID_PUBLIC_KEY + VAPID_PRIVATE_KEY env vars are set; missing keys skip push silently
- Expired push subscriptions (HTTP 410) are deleted automatically

## API routes
- `artifacts/api-server/src/routes/notifications.ts` — all notification REST routes
- Registered at `/api/notifications`
- GET `/` — list (auth: provider | admin, returns last 50)
- PATCH `/read-all` — mark all read (**must stay before** `/:id/read` in router to avoid param collision)
- PATCH `/:id/read` — mark one read
- POST `/subscribe` — save push subscription (upsert on endpoint conflict)
- DELETE `/unsubscribe` — remove push subscription
- GET `/vapid-public-key` — unauthenticated, returns null when not configured

## Trigger wiring
- `routes/requests.ts`: quote selected → `response:${id}:selected`; inspection accepted → `response:${id}:inspection_accepted`; early-access invite → `earlyaccess:${requestId}:${providerId}`
- `lib/autoRelease.ts`: general release invite → `generalrelease:${requestId}:${providerId}`
- `routes/provider.ts`: mark-inspection-complete → `notifyAdmin` with `job:${id}:inspection_complete`

## Frontend
- `artifacts/hasi-aruba/src/components/notification-bell.tsx` — NotificationBell component
- Uses `customFetch` from `@workspace/api-client-react` (added to exports in `lib/api-client-react/src/index.ts`)
- Polls every 60s via `useQuery({ refetchInterval: 60_000 })`
- Push prompt shown once; preference stored in `localStorage` key `hasi_push_pref`
- Bell placed in: provider mobile header, provider desktop sidebar logo area, admin mobile header, admin desktop sidebar logo area

## Service worker push handling
- `public/sw.js` has `push` event listener → calls `self.registration.showNotification()`
- `notificationclick` listener → navigates to `event.notification.data.url`

## VAPID key setup (for production push)
Run: `npx web-push generate-vapid-keys`
Set as secrets: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (e.g. mailto:admin@hasiaruba.com)

**Why:** In-app bell works without VAPID. Push only needs VAPID for background delivery when tab is closed.

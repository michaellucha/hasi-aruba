/**
 * useAutoPushPermission
 *
 * Auto-requests push notification permission when the provider opens the Messages tab.
 *
 * Behaviour:
 *  - On mount: if Notification.permission is already 'granted' but we have no
 *    'subscribed' record in localStorage, silently re-subscribe (covers returning
 *    users whose subscription expired or who switched browsers).
 *  - On trigger(): if permission is 'default', the native browser dialog is shown
 *    and the subscription is registered on grant.
 *  - If permission is 'denied', the hook does nothing.
 *  - State is tracked under PUSH_PREF_KEY in localStorage so the hook never
 *    re-prompts after a decision has been made.
 */

import { useCallback, useEffect } from 'react';
import { customFetch } from '@workspace/api-client-react';
import { PUSH_PREF_KEY } from './use-push-notifications';

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

async function subscribeToVapid(): Promise<void> {
  if (!('serviceWorker' in navigator)) return;

  const { vapidPublicKey } = await customFetch<{ vapidPublicKey: string | null }>(
    '/api/notifications/vapid-public-key',
  );
  if (!vapidPublicKey) return;

  const reg = await navigator.serviceWorker.ready;
  const subscription = await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(vapidPublicKey).buffer as ArrayBuffer,
  });

  const json = subscription.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) return;

  await customFetch<{ ok: boolean }>('/api/notifications/subscribe', {
    method: 'POST',
    body: JSON.stringify({
      endpoint: json.endpoint,
      p256dh: json.keys.p256dh,
      auth: json.keys.auth,
    }),
    headers: { 'Content-Type': 'application/json' },
  });

  localStorage.setItem(PUSH_PREF_KEY, 'subscribed');
}

export function useAutoPushPermission() {
  const supported =
    typeof window !== 'undefined' &&
    'Notification' in window &&
    'serviceWorker' in navigator;

  // On mount: if permission is already granted but no local subscription record,
  // silently re-subscribe without any prompt.
  useEffect(() => {
    if (!supported) return;
    if (Notification.permission !== 'granted') return;
    const pref = localStorage.getItem(PUSH_PREF_KEY);
    if (pref === 'subscribed') return;
    subscribeToVapid().catch((err) =>
      console.warn('[useAutoPushPermission] Silent re-subscribe failed:', err),
    );
  }, [supported]);

  /**
   * Call this on first meaningful user interaction (e.g. opening the Messages tab).
   *  - 'default' → shows native browser permission dialog; subscribes on grant.
   *  - 'granted' → silently re-subscribes if local record is missing.
   *  - 'denied'  → does nothing.
   */
  const trigger = useCallback(async () => {
    if (!supported) return;
    if (Notification.permission === 'denied') return;

    // Already subscribed — nothing to do
    const pref = localStorage.getItem(PUSH_PREF_KEY);
    if (pref === 'subscribed' && Notification.permission === 'granted') return;

    if (Notification.permission === 'default') {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        // User clicked Block — respect silently, do not write 'dismissed'
        return;
      }
    }

    // Permission is (now) granted — register the subscription
    try {
      await subscribeToVapid();
    } catch (err) {
      console.warn('[useAutoPushPermission] Subscribe after prompt failed:', err);
    }
  }, [supported]);

  return { trigger };
}

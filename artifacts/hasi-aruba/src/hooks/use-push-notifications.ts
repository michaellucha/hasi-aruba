/**
 * usePushNotifications — shared push-notification state hook.
 *
 * Single source of truth for push subscription state across both the
 * NotificationBell dropdown and the PushOnboardingBanner.
 *
 * Dismissal is stored as JSON { state: 'dismissed', at: <timestamp> } so the
 * banner can re-appear after 7 days. Legacy plain 'dismissed' values are treated
 * as expired (i.e. the banner will show again).
 */

import { useState, useEffect, useCallback } from 'react';
import { customFetch } from '@workspace/api-client-react';

export const PUSH_PREF_KEY = 'hasi_push_pref';
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

// ─── Storage helpers ──────────────────────────────────────────────────────────

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

type PrefState = { state: 'subscribed' | 'dismissed' | null; dismissedAt?: number };

function readPref(): PrefState {
  const raw = localStorage.getItem(PUSH_PREF_KEY);
  if (!raw) return { state: null };
  if (raw === 'subscribed') return { state: 'subscribed' };
  // Legacy plain 'dismissed' — treat dismissedAt as 0 so it counts as expired
  if (raw === 'dismissed') return { state: 'dismissed', dismissedAt: 0 };
  try {
    const parsed = JSON.parse(raw);
    if (parsed.state === 'dismissed') return { state: 'dismissed', dismissedAt: parsed.at ?? 0 };
    if (parsed.state === 'subscribed') return { state: 'subscribed' };
  } catch { /* malformed — ignore */ }
  return { state: null };
}

function writeDismissed() {
  localStorage.setItem(PUSH_PREF_KEY, JSON.stringify({ state: 'dismissed', at: Date.now() }));
}

function writeSubscribed() {
  localStorage.setItem(PUSH_PREF_KEY, 'subscribed');
}

function clearPref() {
  localStorage.removeItem(PUSH_PREF_KEY);
}

function isDismissalExpired(dismissedAt: number): boolean {
  // dismissedAt === 0 means legacy value — treat as expired so the banner reappears
  if (dismissedAt === 0) return true;
  return Date.now() - dismissedAt > SEVEN_DAYS_MS;
}

// ─── Hook ─────────────────────────────────────────────────────────────────────

export type PushState = ReturnType<typeof usePushNotifications>;

export function usePushNotifications() {
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [isDismissedRecently, setIsDismissedRecently] = useState(false);
  const [isLoading, setIsLoading] = useState(false);

  // Read localStorage on mount
  useEffect(() => {
    const pref = readPref();
    if (pref.state === 'subscribed') {
      setIsSubscribed(true);
      setIsDismissedRecently(false);
    } else if (pref.state === 'dismissed') {
      setIsSubscribed(false);
      setIsDismissedRecently(!isDismissalExpired(pref.dismissedAt ?? 0));
    } else {
      setIsSubscribed(false);
      setIsDismissedRecently(false);
    }
  }, []);

  // ─── Enable ───────────────────────────────────────────────────────────────

  const handleEnable = useCallback(async (): Promise<'subscribed' | 'denied' | 'error'> => {
    if (!('Notification' in window) || !('serviceWorker' in navigator)) return 'error';
    setIsLoading(true);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        // Don't write dismissed here — let the caller decide (user didn't tap "Not now")
        return 'denied';
      }

      const { vapidPublicKey } = await customFetch<{ vapidPublicKey: string | null }>(
        '/api/notifications/vapid-public-key'
      );
      if (!vapidPublicKey) return 'error';

      const reg = await navigator.serviceWorker.ready;
      const subscription = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(vapidPublicKey).buffer as ArrayBuffer,
      });

      const json = subscription.toJSON();
      if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) return 'error';

      await customFetch<{ ok: boolean }>('/api/notifications/subscribe', {
        method: 'POST',
        body: JSON.stringify({
          endpoint: json.endpoint,
          p256dh: json.keys.p256dh,
          auth: json.keys.auth,
        }),
        headers: { 'Content-Type': 'application/json' },
      });

      writeSubscribed();
      setIsSubscribed(true);
      setIsDismissedRecently(false);
      return 'subscribed';
    } catch (err) {
      console.warn('Push subscription failed:', err);
      return 'error';
    } finally {
      setIsLoading(false);
    }
  }, []);

  // ─── Dismiss ──────────────────────────────────────────────────────────────

  const handleDismiss = useCallback(() => {
    writeDismissed();
    setIsDismissedRecently(true);
  }, []);

  // ─── Disable ──────────────────────────────────────────────────────────────

  const handleDisable = useCallback(async () => {
    if (!('serviceWorker' in navigator)) return;
    setIsLoading(true);
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        await customFetch<{ ok: boolean }>('/api/notifications/unsubscribe', {
          method: 'DELETE',
          body: JSON.stringify({ endpoint: sub.endpoint }),
          headers: { 'Content-Type': 'application/json' },
        });
        await sub.unsubscribe();
      }
      clearPref();
      setIsSubscribed(false);
      setIsDismissedRecently(false);
    } catch (err) {
      console.warn('Push unsubscribe failed:', err);
    } finally {
      setIsLoading(false);
    }
  }, []);

  // ─── Derived state ────────────────────────────────────────────────────────

  const supported = typeof window !== 'undefined' && 'Notification' in window && 'serviceWorker' in navigator;

  const permissionDenied = supported && Notification.permission === 'denied';

  // showPrompt: used by the bell dropdown mini-prompt
  const showPrompt = supported && !isSubscribed && !isDismissedRecently && !permissionDenied;

  // showBanner: used by the full onboarding banner (shows even when permission denied,
  // but with different content; also shows on iOS-not-installed)
  const showBanner = !isSubscribed && !isDismissedRecently;

  return {
    isSubscribed,
    isDismissedRecently,
    isLoading,
    showPrompt,
    showBanner,
    permissionDenied,
    supported,
    handleEnable,
    handleDismiss,
    handleDisable,
  };
}

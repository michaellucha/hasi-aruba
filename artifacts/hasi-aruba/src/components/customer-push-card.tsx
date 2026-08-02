/**
 * CustomerPushCard — push-notification onboarding for the customer status page.
 *
 * Shown below the status badge for non-terminal requests. Manages its own state
 * via localStorage so dismissals survive page reloads (7-day re-prompt).
 *
 * No auth context required — customers are identified by their statusToken.
 */
import { useState, useEffect, useCallback } from 'react';
import { Bell, BellOff, CheckCircle2, ChevronRight, Smartphone } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/contexts/i18n-context';

// ─── helpers ────────────────────────────────────────────────────────────────

function isIos(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iphone|ipad|ipod/i.test(navigator.userAgent);
}

function isPwa(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as any).standalone === true
  );
}

const SEVEN_DAYS = 7 * 24 * 60 * 60 * 1000;

type StoredState =
  | 'subscribed'
  | 'disabled'
  | { state: 'dismissed'; at: number };

function readStorage(token: string): StoredState | null {
  try {
    const raw = localStorage.getItem(`hasi_push_${token}`);
    if (!raw) return null;
    if (raw === 'subscribed') return 'subscribed';
    if (raw === 'disabled') return 'disabled';
    const parsed = JSON.parse(raw);
    if (parsed?.state === 'dismissed' && typeof parsed.at === 'number') {
      return parsed as StoredState;
    }
    return null;
  } catch {
    return null;
  }
}

function writeStorage(token: string, value: StoredState): void {
  try {
    if (value === 'subscribed' || value === 'disabled') {
      localStorage.setItem(`hasi_push_${token}`, value);
    } else {
      localStorage.setItem(`hasi_push_${token}`, JSON.stringify(value));
    }
  } catch { /* storage full */ }
}

// ─── component ──────────────────────────────────────────────────────────────

type UIState =
  | 'hidden'        // unsupported browser — never show
  | 'dismissed'     // dismissed recently → show small link
  | 'ios'           // iOS Safari not-PWA → install guide
  | 'blocked'       // permission denied
  | 'card'          // main offer card
  | 'loading'       // subscribing in progress
  | 'success'       // subscribed (persists across reloads)
  | 'disabling'     // unsubscribe in progress
  | 'disabled';     // customer explicitly turned off push for this request

interface Props {
  token: string;
  /** Base URL prefix for API calls (from vite env or relative). */
  apiBase?: string;
}

export function CustomerPushCard({ token, apiBase = '' }: Props) {
  const { t } = useI18n();
  const [uiState, setUiState] = useState<UIState>('hidden');
  const [error, setError] = useState<string | null>(null);

  // Determine initial UI state on mount (client-side only)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;

    const stored = readStorage(token);

    // Show success strip (with disable button) when already subscribed
    if (stored === 'subscribed') {
      setUiState('success');
      return;
    }

    // Show disabled strip (with re-enable option) when customer turned off push
    if (stored === 'disabled') {
      setUiState('disabled');
      return;
    }

    if (stored !== null && typeof stored === 'object' && stored.state === 'dismissed') {
      const age = Date.now() - stored.at;
      if (age < SEVEN_DAYS) {
        setUiState('dismissed');
        return;
      }
      // 7 days elapsed → treat as fresh
    }

    if (Notification.permission === 'denied') {
      setUiState('blocked');
      return;
    }

    if (isIos() && !isPwa()) {
      setUiState('ios');
      return;
    }

    setUiState('card');
  }, [token]);

  const handleEnable = useCallback(async () => {
    setError(null);
    setUiState('loading');

    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        setUiState('blocked');
        return;
      }

      const reg = await navigator.serviceWorker.ready;
      const vapidResp = await fetch(`${apiBase}/api/notifications/vapid-public-key`);
      const { vapidPublicKey } = await vapidResp.json();
      if (!vapidPublicKey) throw new Error('VAPID key unavailable');

      // Convert base64url VAPID key to Uint8Array
      const raw = vapidPublicKey.replace(/-/g, '+').replace(/_/g, '/');
      const padded = raw + '='.repeat((4 - raw.length % 4) % 4);
      const bytes = Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));

      const subscription = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: bytes,
      });

      const { endpoint, keys } = subscription.toJSON() as {
        endpoint: string;
        keys: { p256dh: string; auth: string };
      };

      const resp = await fetch(`${apiBase}/api/requests/status/${token}/subscribe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint, p256dh: keys.p256dh, auth: keys.auth }),
      });

      if (!resp.ok) throw new Error(`Server error ${resp.status}`);

      writeStorage(token, 'subscribed');
      setUiState('success');
    } catch (err: any) {
      setUiState('card');
      setError(err?.message ?? 'Could not enable notifications');
    }
  }, [token, apiBase]);

  const handleDisable = useCallback(async () => {
    setError(null);
    setUiState('disabling');
    try {
      // Retrieve the current browser PushSubscription endpoint (per-device)
      let endpoint: string | null = null;
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.ready;
        const sub = await reg.pushManager.getSubscription();
        endpoint = sub?.endpoint ?? null;
      }

      if (!endpoint) {
        // No active browser subscription found — cannot confirm server deactivation
        setUiState('success');
        setError(t('customer.push.disableErrorNoSub'));
        return;
      }

      const resp = await fetch(`${apiBase}/api/requests/status/${token}/subscribe`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint }),
      });

      if (!resp.ok) {
        throw new Error(`Server error ${resp.status}`);
      }

      // Only persist disabled state after the server confirms deactivation
      writeStorage(token, 'disabled');
      setUiState('disabled');
    } catch (err: any) {
      // Network error or non-OK response — stay subscribed and show retryable error
      setUiState('success');
      setError(err?.message ?? t('customer.push.disableError'));
    }
  }, [token, apiBase, t]);

  const handleReenable = useCallback(() => {
    // Clear the disabled flag and restart the subscribe flow
    try { localStorage.removeItem(`hasi_push_${token}`); } catch { /* ignore */ }
    setUiState('card');
  }, [token]);

  const handleDismiss = useCallback(() => {
    writeStorage(token, { state: 'dismissed', at: Date.now() });
    setUiState('dismissed');
  }, [token]);

  // ── Render nothing if unsupported ─────────────────────────────────────────
  if (uiState === 'hidden') return null;

  // ── Small "Enable" link after dismissal ──────────────────────────────────
  if (uiState === 'dismissed') {
    return (
      <div className="flex items-center gap-1.5 mb-4">
        <Bell className="h-3.5 w-3.5 text-muted-foreground" />
        <button
          onClick={() => setUiState('card')}
          className="text-xs text-muted-foreground hover:text-foreground underline underline-offset-2 transition-colors"
        >
          {t('push.enable')}
        </button>
      </div>
    );
  }

  // ── Success strip (subscribed) ────────────────────────────────────────────
  if (uiState === 'success') {
    return (
      <div className="flex items-start gap-3 px-4 py-3 rounded-lg bg-green-50 border border-green-200 mb-6">
        <CheckCircle2 className="h-4 w-4 mt-0.5 text-green-600 shrink-0" />
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-green-800">{t('customer.push.success')}</p>
          <p className="text-xs text-green-700 mt-0.5">{t('customer.push.successMsg')}</p>
          <button
            onClick={handleDisable}
            className="mt-1.5 text-xs text-green-700 hover:text-green-900 underline underline-offset-2 transition-colors"
          >
            {t('customer.push.disable')}
          </button>
        </div>
      </div>
    );
  }

  // ── Disabling strip (in progress) ─────────────────────────────────────────
  if (uiState === 'disabling') {
    return (
      <div className="flex items-start gap-3 px-4 py-3 rounded-lg bg-muted/60 border mb-6">
        <BellOff className="h-4 w-4 mt-0.5 text-muted-foreground shrink-0" />
        <p className="text-sm text-muted-foreground">{t('customer.push.disabling')}</p>
      </div>
    );
  }

  // ── Disabled strip ────────────────────────────────────────────────────────
  if (uiState === 'disabled') {
    return (
      <div className="flex items-start gap-3 px-4 py-3 rounded-lg bg-muted/60 border mb-6">
        <BellOff className="h-4 w-4 mt-0.5 text-muted-foreground shrink-0" />
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium text-foreground">{t('customer.push.disabled')}</p>
          <p className="text-xs text-muted-foreground mt-0.5">{t('customer.push.disabledMsg')}</p>
          <button
            onClick={handleReenable}
            className="mt-1.5 text-xs text-foreground hover:text-primary underline underline-offset-2 transition-colors"
          >
            {t('customer.push.reenable')}
          </button>
        </div>
      </div>
    );
  }

  // ── Blocked strip ─────────────────────────────────────────────────────────
  if (uiState === 'blocked') {
    return (
      <div className="flex items-start gap-3 px-4 py-3 rounded-lg bg-amber-50 border border-amber-200 mb-6">
        <BellOff className="h-4 w-4 mt-0.5 text-amber-600 shrink-0" />
        <p className="text-sm text-amber-800">{t('push.blocked')}</p>
      </div>
    );
  }

  // ── iOS install guide ─────────────────────────────────────────────────────
  if (uiState === 'ios') {
    return (
      <div className="rounded-xl border bg-card p-5 mb-6 shadow-sm">
        <div className="flex items-start gap-3 mb-4">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
            <Smartphone className="h-4 w-4" />
          </div>
          <div>
            <p className="font-semibold text-sm">{t('push.ios.title')}</p>
            <p className="text-sm text-muted-foreground mt-0.5">{t('push.ios.message')}</p>
          </div>
        </div>
        <ol className="space-y-1.5 text-sm text-muted-foreground list-none pl-0">
          {['install.ios.step1','install.ios.step2','install.ios.step3','install.ios.step4','install.ios.step5','push.ios.step6','push.ios.step7'].map((key, i) => (
            <li key={key} className="flex items-start gap-2">
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold">
                {i + 1}
              </span>
              <span>{t(key)}</span>
            </li>
          ))}
        </ol>
        <button
          onClick={handleDismiss}
          className="mt-4 text-xs text-muted-foreground hover:text-foreground underline underline-offset-2"
        >
          {t('push.notNow')}
        </button>
      </div>
    );
  }

  // ── Main offer card (card | loading) ────────────────────────────────────
  return (
    <div className="rounded-xl border bg-card p-5 mb-6 shadow-sm">
      <div className="flex items-start gap-3 mb-4">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-secondary/10 text-secondary">
          <Bell className="h-4 w-4" />
        </div>
        <div className="flex-1 min-w-0">
          <p className="font-semibold text-sm">{t('customer.push.title')}</p>
          <p className="text-sm text-muted-foreground mt-0.5">{t('customer.push.message')}</p>
        </div>
      </div>

      {error && (
        <p className="text-xs text-destructive mb-3">{error}</p>
      )}

      <div className="flex items-center gap-3">
        <Button
          size="sm"
          onClick={handleEnable}
          disabled={uiState === 'loading'}
          className="gap-1.5"
        >
          {uiState === 'loading' ? (
            <>{t('push.enabling')}</>
          ) : (
            <>
              <ChevronRight className="h-3.5 w-3.5" />
              {t('push.enable')}
            </>
          )}
        </Button>
        {uiState !== 'loading' && (
          <button
            onClick={handleDismiss}
            className="text-sm text-muted-foreground hover:text-foreground transition-colors"
          >
            {t('push.notNow')}
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * useInstallPrompt — captures the browser's beforeinstallprompt event.
 *
 * Accepts an optional `storageKey` — when provided, the prompt is
 * suppressed once the user has dismissed it (persisted to localStorage).
 *
 * Returned properties:
 *   canShow       — true when an install prompt is available and not yet dismissed
 *   canInstall    — alias for canShow (for direct use without a storage key)
 *   isIos         — true on iOS Safari (beforeinstallprompt not fired; show manual instructions)
 *   isStandalone  — true when the app is already running in standalone (installed) mode
 *   triggerInstall — calls the deferred prompt; resolves to the user's choice or null
 *   dismiss        — marks the prompt dismissed in localStorage under storageKey
 */
import { useState, useEffect, useCallback } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface UseInstallPromptResult {
  /** true when an install prompt is available and not yet dismissed */
  canShow: boolean;
  /** alias for canShow — use when no storage key is needed */
  canInstall: boolean;
  /** true on iOS Safari where beforeinstallprompt is not supported */
  isIos: boolean;
  /** true when the app is running in standalone / installed mode */
  isStandalone: boolean;
  triggerInstall: () => Promise<'accepted' | 'dismissed' | null>;
  /** Persist a dismissal under storageKey so the prompt won't show again */
  dismiss: (storageKey?: string) => void;
}

function detectIos(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iphone|ipad|ipod/i.test(navigator.userAgent);
}

function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    ('standalone' in navigator &&
      (navigator as { standalone?: boolean }).standalone === true)
  );
}

export function useInstallPrompt(storageKey?: string): UseInstallPromptResult {
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [dismissed, setDismissed] = useState<boolean>(() => {
    if (!storageKey) return false;
    try {
      return localStorage.getItem(storageKey) === 'true';
    } catch {
      return false;
    }
  });

  const isIos = detectIos();
  const isStandalone = detectStandalone();

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  useEffect(() => {
    const handler = () => {
      setDeferredPrompt(null);
    };
    window.addEventListener('appinstalled', handler);
    return () => window.removeEventListener('appinstalled', handler);
  }, []);

  const triggerInstall = useCallback(async (): Promise<
    'accepted' | 'dismissed' | null
  > => {
    if (!deferredPrompt) return null;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    setDeferredPrompt(null);
    return outcome;
  }, [deferredPrompt]);

  const dismiss = useCallback((key?: string) => {
    const k = key ?? storageKey;
    if (k) {
      try {
        localStorage.setItem(k, 'true');
      } catch {}
    }
    setDismissed(true);
  }, [storageKey]);

  // canShow: true when there's something to show (native prompt or iOS instructions)
  // and the user hasn't dismissed it
  const hasPromptAvailable = !!deferredPrompt || isIos;
  const canShow = hasPromptAvailable && !dismissed && !isStandalone;

  return {
    canShow,
    canInstall: canShow,
    isIos,
    isStandalone,
    triggerInstall,
    dismiss,
  };
}

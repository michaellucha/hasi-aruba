import { useState, useEffect } from 'react';

/**
 * Detects whether the app is already running in standalone (installed) mode.
 * Works on both Android (display-mode: standalone) and iOS (navigator.standalone).
 */
export function isRunningStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  // iOS Safari sets navigator.standalone
  if ((navigator as unknown as { standalone?: boolean }).standalone === true) return true;
  // All others: check the CSS display-mode media query
  return window.matchMedia('(display-mode: standalone)').matches;
}

/**
 * Detects iOS/iPadOS Safari where beforeinstallprompt is not available.
 */
export function isIosSafari(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = navigator.userAgent;
  const isIos = /iphone|ipad|ipod/i.test(ua);
  // iOS Chrome and Firefox carry CriOS / FxiOS — only native Safari matters for Add to Home Screen
  const isSafari = /safari/i.test(ua) && !/chrome|crios|fxios|android/i.test(ua);
  return isIos && isSafari;
}

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

interface UseInstallPromptResult {
  /** True when we can show something to the user (Android button or iOS instructions). */
  canShow: boolean;
  /** True on iOS Safari — show manual instructions instead of a button. */
  isIos: boolean;
  /** Trigger the native Android install prompt. Resolves when the user responds. */
  triggerInstall: () => Promise<void>;
  /** Dismiss and persist the dismissal to localStorage. */
  dismiss: (storageKey: string) => void;
}

/**
 * Hook for PWA install prompt.
 *
 * @param storageKey  localStorage key to store dismissal (e.g. "install-dismissed-provider").
 */
export function useInstallPrompt(storageKey: string): UseInstallPromptResult {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [dismissed, setDismissed] = useState<boolean>(() => {
    try { return localStorage.getItem(storageKey) === 'true'; } catch { return false; }
  });

  useEffect(() => {
    // Never show anything if already installed or previously dismissed
    if (isRunningStandalone() || dismissed) return;

    const handler = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, [dismissed]);

  const ios = isIosSafari();
  // Show if: Android has a deferred prompt, OR it's iOS Safari and not standalone
  const canShow = !dismissed && !isRunningStandalone() && (deferredPrompt !== null || ios);

  const triggerInstall = async () => {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      try { localStorage.setItem(storageKey, 'true'); } catch { /* ignore */ }
      setDismissed(true);
    }
    setDeferredPrompt(null);
  };

  const dismiss = (key: string) => {
    try { localStorage.setItem(key, 'true'); } catch { /* ignore */ }
    setDismissed(true);
  };

  return { canShow, isIos: ios, triggerInstall, dismiss };
}

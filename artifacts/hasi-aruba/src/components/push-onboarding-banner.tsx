/**
 * PushOnboardingBanner — dismissible post-login push notification prompt.
 *
 * Shown to logged-in providers and admins who haven't enabled push yet.
 * Adapts its content based on:
 *   - iOS/iPadOS device not running as installed PWA → show install guidance
 *   - Browser permission denied → show blocked instructions
 *   - Otherwise → show enable / not-now UI
 */

import { useState } from 'react';
import { Bell, BellOff, X, Smartphone } from 'lucide-react';
import { useI18n } from '@/contexts/i18n-context';
import type { PushState } from '@/hooks/use-push-notifications';

// ─── Device detection ─────────────────────────────────────────────────────────

function isIOS(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent) && !(window as unknown as { MSStream?: unknown }).MSStream;
}

function isPWA(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    !!(navigator as unknown as { standalone?: boolean }).standalone
  );
}

// ─── iOS install guidance ─────────────────────────────────────────────────────

function IOSInstallGuide({ onDismiss }: { onDismiss: () => void }) {
  const { t } = useI18n();
  const steps = [
    t('install.ios.step1'),
    t('install.ios.step2'),
    t('install.ios.step3'),
    t('install.ios.step4'),
    t('install.ios.step5'),
    t('push.ios.step6'),
    t('push.ios.step7'),
  ];

  return (
    <div className="border-b border-border bg-blue-50/60 dark:bg-blue-950/30 px-4 py-3">
      <div className="max-w-2xl mx-auto">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="h-8 w-8 rounded-lg bg-blue-100 dark:bg-blue-900/40 flex items-center justify-center shrink-0 mt-0.5">
              <Smartphone className="h-4 w-4 text-blue-600 dark:text-blue-400" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-foreground mb-1">{t('push.ios.title')}</p>
              <p className="text-xs text-muted-foreground mb-2">{t('push.ios.message')}</p>
              <ol className="space-y-0.5">
                {steps.map((step, i) => (
                  <li key={i} className="flex items-baseline gap-2 text-xs text-muted-foreground">
                    <span className="shrink-0 h-4 w-4 rounded-full bg-blue-100 dark:bg-blue-900/40 text-blue-600 dark:text-blue-400 text-[10px] font-bold flex items-center justify-center">
                      {i + 1}
                    </span>
                    {step}
                  </li>
                ))}
              </ol>
            </div>
          </div>
          <button
            onClick={onDismiss}
            className="shrink-0 p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-black/5 transition-colors mt-0.5"
            aria-label="Dismiss"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Blocked message ──────────────────────────────────────────────────────────

function BlockedBanner({ onDismiss }: { onDismiss: () => void }) {
  const { t } = useI18n();
  return (
    <div className="border-b border-border bg-muted/50 px-4 py-2.5">
      <div className="max-w-2xl mx-auto flex items-center gap-3">
        <BellOff className="h-4 w-4 text-muted-foreground shrink-0" />
        <p className="text-xs text-muted-foreground flex-1">{t('push.blocked')}</p>
        <button
          onClick={onDismiss}
          className="shrink-0 p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-black/5 transition-colors"
          aria-label="Dismiss"
        >
          <X className="h-3 w-3" />
        </button>
      </div>
    </div>
  );
}

// ─── Main banner ──────────────────────────────────────────────────────────────

interface PushOnboardingBannerProps {
  recipientType: 'provider' | 'admin';
  push: PushState;
}

export function PushOnboardingBanner({ recipientType, push }: PushOnboardingBannerProps) {
  const { t } = useI18n();
  const [enabling, setEnabling] = useState(false);

  if (!push.showBanner) return null;

  // iOS device not running as installed PWA → guide them to install first
  if (isIOS() && !isPWA()) {
    return <IOSInstallGuide onDismiss={push.handleDismiss} />;
  }

  // Browser permission hard-denied → show blocked message
  if (push.permissionDenied) {
    return <BlockedBanner onDismiss={push.handleDismiss} />;
  }

  const titleKey = recipientType === 'admin' ? 'push.banner.admin.title' : 'push.banner.provider.title';
  const msgKey   = recipientType === 'admin' ? 'push.banner.admin.message' : 'push.banner.provider.message';

  const handleEnable = async () => {
    setEnabling(true);
    await push.handleEnable();
    setEnabling(false);
  };

  return (
    <div className="border-b border-border bg-secondary/8 px-4 py-3">
      <div className="max-w-2xl mx-auto flex items-center gap-3">
        <div className="h-8 w-8 rounded-lg bg-secondary/15 flex items-center justify-center shrink-0">
          <Bell className="h-4 w-4 text-secondary" />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-foreground leading-tight">{t(titleKey)}</p>
          <p className="text-xs text-muted-foreground mt-0.5 leading-snug">{t(msgKey)}</p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={handleEnable}
            disabled={enabling || push.isLoading}
            className="text-xs font-semibold text-white bg-secondary hover:bg-secondary/90 disabled:opacity-60 transition-colors px-3 py-1.5 rounded-lg whitespace-nowrap"
          >
            {enabling || push.isLoading ? t('push.enabling') : t('push.enable')}
          </button>
          <button
            onClick={push.handleDismiss}
            className="text-xs text-muted-foreground hover:text-foreground transition-colors whitespace-nowrap"
          >
            {t('push.notNow')}
          </button>
        </div>
      </div>
    </div>
  );
}

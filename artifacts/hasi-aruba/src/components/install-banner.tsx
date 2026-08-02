import React from 'react';
import { useInstallPrompt } from '@/hooks/use-install-prompt';
import { useI18n } from '@/contexts/i18n-context';
import { X, Download, Share } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface InstallBannerProps {
  /** 'provider' or 'customer' — controls copy and localStorage key */
  variant: 'provider' | 'customer';
}

const STORAGE_KEYS = {
  provider: 'hasi-install-dismissed-provider',
  customer: 'hasi-install-dismissed-customer',
};

export function InstallBanner({ variant }: InstallBannerProps) {
  const { t } = useI18n();
  const storageKey = STORAGE_KEYS[variant];
  const { canShow, isIos, triggerInstall, dismiss } = useInstallPrompt(storageKey);

  if (!canShow) return null;

  const titleKey = variant === 'provider' ? 'install.provider.title' : 'install.customer.title';
  const descKey  = variant === 'provider' ? 'install.provider.description' : 'install.customer.description';

  const handleDismiss = () => dismiss(storageKey);

  if (isIos) {
    return (
      <div className="relative rounded-xl border border-secondary/30 bg-secondary/5 p-4 text-sm">
        <button
          onClick={handleDismiss}
          className="absolute right-3 top-3 text-muted-foreground hover:text-foreground transition-colors"
          aria-label="Dismiss"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="flex items-center gap-2 mb-3 pr-6">
          {/* Mini app icon */}
          <div className="h-9 w-9 shrink-0 rounded-xl overflow-hidden bg-[#062647] flex items-center justify-center">
            <span className="text-white font-bold text-lg leading-none">H</span>
          </div>
          <p className="font-semibold text-foreground">{t(titleKey)}</p>
        </div>

        <ol className="space-y-1.5 text-muted-foreground pl-1">
          <li className="flex items-start gap-2">
            <span className="shrink-0 font-semibold text-secondary">1.</span>
            {t('install.ios.step1')}
          </li>
          <li className="flex items-start gap-2">
            <span className="shrink-0 font-semibold text-secondary">2.</span>
            <span className="flex items-center gap-1 flex-wrap">
              {t('install.ios.step2')}
              <Share className="h-3.5 w-3.5 text-secondary inline shrink-0" />
            </span>
          </li>
          <li className="flex items-start gap-2">
            <span className="shrink-0 font-semibold text-secondary">3.</span>
            {t('install.ios.step3')}
          </li>
          <li className="flex items-start gap-2">
            <span className="shrink-0 font-semibold text-secondary">4.</span>
            {t('install.ios.step4')}
          </li>
          <li className="flex items-start gap-2">
            <span className="shrink-0 font-semibold text-secondary">5.</span>
            {t('install.ios.step5')}
          </li>
        </ol>

        <button
          onClick={handleDismiss}
          className="mt-3 text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground transition-colors"
        >
          {t('install.notNow')}
        </button>
      </div>
    );
  }

  // Android / desktop: real install button
  return (
    <div className="relative rounded-xl border border-secondary/30 bg-secondary/5 p-4">
      <button
        onClick={handleDismiss}
        className="absolute right-3 top-3 text-muted-foreground hover:text-foreground transition-colors"
        aria-label="Dismiss"
      >
        <X className="h-4 w-4" />
      </button>

      <div className="flex items-start gap-3 pr-6">
        <div className="h-10 w-10 shrink-0 rounded-xl overflow-hidden bg-[#062647] flex items-center justify-center">
          <span className="text-white font-bold text-xl leading-none">H</span>
        </div>
        <div className="flex-1 min-w-0">
          <p className="font-semibold text-sm text-foreground mb-0.5">{t(titleKey)}</p>
          <p className="text-xs text-muted-foreground leading-relaxed">{t(descKey)}</p>
          <div className="flex items-center gap-2 mt-3 flex-wrap">
            <Button
              size="sm"
              onClick={() => { triggerInstall(); }}
              className="gap-1.5"
            >
              <Download className="h-3.5 w-3.5" />
              {t('install.action')}
            </Button>
            <button
              onClick={handleDismiss}
              className="text-xs text-muted-foreground hover:text-foreground transition-colors"
            >
              {t('install.notNow')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

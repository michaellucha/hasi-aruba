import { X, Share } from 'lucide-react';
import { useInstallPrompt } from '@/hooks/use-install-prompt';
import { useI18n } from '@/contexts/i18n-context';

/**
 * Slim fixed-bottom install bar — shown on mobile only (hidden lg+).
 * Android: shows a one-tap Install button.
 * iOS Safari: shows a short "Share → Add to Home Screen" hint.
 * Disappears once dismissed or the app is installed.
 */
export function AppInstallBar() {
  const { t } = useI18n();
  const { canShow, isIos, triggerInstall, dismiss } = useInstallPrompt('hasi-install-bar-dismissed');

  if (!canShow) return null;

  return (
    <div
      className="lg:hidden fixed bottom-0 left-0 right-0 z-50 border-t border-[#e2e8f0] bg-white"
      style={{
        boxShadow: '0 -2px 12px rgba(6,43,79,0.08)',
        paddingBottom: 'env(safe-area-inset-bottom)',
      }}
    >
      <div className="flex items-center gap-3 px-4 py-3">
        {/* Hasi icon */}
        <div className="h-8 w-8 shrink-0 rounded-lg bg-[#062647] flex items-center justify-center">
          <span className="text-white font-bold text-sm leading-none select-none">H</span>
        </div>

        <span className="flex-1 text-sm font-semibold text-[#062B4F] truncate">
          Install Hasi
        </span>

        {isIos ? (
          /* iOS: no programmatic prompt — short instructional hint */
          <span className="shrink-0 flex items-center gap-1 text-xs text-[#60758A]">
            <Share className="h-3.5 w-3.5" />
            Add to Home Screen
          </span>
        ) : (
          <button
            onClick={() => triggerInstall()}
            className="shrink-0 bg-[#10A6A6] hover:bg-[#0D8F8F] active:bg-[#0B7C7C] text-white text-xs font-semibold px-3 py-1.5 rounded-lg transition-colors"
          >
            {t('install.action')}
          </button>
        )}

        <button
          onClick={() => dismiss('hasi-install-bar-dismissed')}
          className="shrink-0 p-1 text-[#60758A] hover:text-[#062B4F] transition-colors"
          aria-label="Dismiss"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

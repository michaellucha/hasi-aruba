import { useI18n } from '@/contexts/i18n-context';

export function NewMessagesDivider() {
  const { t } = useI18n();

  return (
    <div className="flex items-center gap-3 px-4 my-3">
      <div className="flex-1 h-px bg-secondary/40" />
      <span className="text-xs text-secondary font-semibold shrink-0">
        {t('chat.newMessages')}
      </span>
      <div className="flex-1 h-px bg-secondary/40" />
    </div>
  );
}

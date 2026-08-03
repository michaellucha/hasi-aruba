import { ArrowLeft, MessageCircle } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { useI18n } from '@/contexts/i18n-context';
import type { Conversation } from './types';

interface ChatHeaderProps {
  conversation: Conversation;
  onBack?: () => void;
  showBack?: boolean;
}

const STATUS_BADGE_CLS: Record<string, string> = {
  completed: 'bg-green-50 text-green-700 border-green-200',
  in_progress: 'bg-cyan-50 text-cyan-700 border-cyan-200',
  cancelled: 'bg-muted text-muted-foreground border-border',
};

export function ChatHeader({ conversation, onBack, showBack }: ChatHeaderProps) {
  const { t } = useI18n();

  const badgeCls = STATUS_BADGE_CLS[conversation.jobStatus ?? ''] ?? 'bg-muted text-muted-foreground border-border';

  return (
    <div className="flex items-center gap-3 px-4 py-3 border-b bg-background shrink-0">
      {showBack && onBack && (
        <button
          onClick={onBack}
          className="flex items-center justify-center h-8 w-8 rounded-full hover:bg-muted transition-colors shrink-0"
          aria-label={t('common.back')}
        >
          <ArrowLeft className="h-4 w-4" />
        </button>
      )}

      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-secondary/15 text-secondary">
        <MessageCircle className="h-4 w-4" />
      </div>

      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          {conversation.jobTitle && (
            <p className="font-semibold text-sm leading-tight truncate">{conversation.jobTitle}</p>
          )}
          {conversation.jobNumber && (
            <span className="font-mono text-xs text-muted-foreground shrink-0">{conversation.jobNumber}</span>
          )}
          {conversation.jobStatus && (
            <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium border shrink-0 ${badgeCls}`}>
              {conversation.jobStatus.replace(/_/g, ' ')}
            </span>
          )}
        </div>
        <p className="text-xs text-muted-foreground mt-0.5">
          {conversation.otherParticipant.name}
          {' · '}
          <span className="capitalize">{conversation.otherParticipant.role}</span>
        </p>
      </div>

      {(conversation.unreadCount ?? 0) > 0 && (
        <Badge className="shrink-0 bg-secondary text-secondary-foreground text-xs min-w-[1.25rem] justify-center">
          {(conversation.unreadCount ?? 0) > 99 ? '99+' : conversation.unreadCount}
        </Badge>
      )}
    </div>
  );
}

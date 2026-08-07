import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Send, Paperclip, X, Loader2, ShieldAlert, Sparkles } from 'lucide-react';
import { useI18n } from '@/contexts/i18n-context';
import { PhotoAttachmentPreview } from './PhotoAttachmentPreview';
import { requestAttachmentUploadUrl } from '@/lib/chat-hooks';

const MAX_LENGTH = 2000;

interface PendingPhoto {
  localUrl: string;
  uploadTokenId: string | null;
  uploading: boolean;
  progress?: number;
  error?: string;
  mimeType?: string;
}

interface MessageComposerProps {
  /** Conversation UUID — needed for the attachment upload URL endpoint */
  conversationId: string;
  /** Provider / admin auth headers */
  authHeaders?: Record<string, string>;
  /**
   * Called on send (text message) or save (edit).
   * uploadTokenId is provided when a photo was successfully uploaded.
   */
  onSend: (body: string, uploadTokenId?: string) => void;
  onImproveWithAssist?: (draft: string, onApprove: (text: string) => void) => void;
  disabled?: boolean;
  /** Initial value — set when editing an existing message */
  initialValue?: string;
  /** When true, shows "Save" mode with a cancel banner */
  editMode?: boolean;
  onCancelEdit?: () => void;
}

export function MessageComposer({
  conversationId,
  authHeaders,
  onSend,
  onImproveWithAssist,
  disabled = false,
  initialValue = '',
  editMode = false,
  onCancelEdit,
}: MessageComposerProps) {
  const { t } = useI18n();
  const [text, setText] = useState(initialValue);
  const [sending, setSending] = useState(false);
  const [photo, setPhoto] = useState<PendingPhoto | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const composerRef = useRef<HTMLDivElement>(null);

  // Sync initial value when entering edit mode
  useEffect(() => {
    setText(initialValue);
    setTimeout(() => textareaRef.current?.focus(), 50);
  }, [initialValue]);

  // Auto-resize textarea
  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = `${Math.min(ta.scrollHeight, 140)}px`;
  }, [text]);

  // iOS/Android keyboard — lift composer above the soft keyboard
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const handleResize = () => {
      const offset = window.innerHeight - vv.height - vv.offsetTop;
      if (composerRef.current) {
        composerRef.current.style.bottom = `${Math.max(offset, 0)}px`;
      }
    };
    vv.addEventListener('resize', handleResize);
    vv.addEventListener('scroll', handleResize);
    return () => {
      vv.removeEventListener('resize', handleResize);
      vv.removeEventListener('scroll', handleResize);
    };
  }, []);

  const handleFileChange = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      e.target.value = '';

      const localUrl = URL.createObjectURL(file);
      setPhoto({ localUrl, uploadTokenId: null, uploading: true, progress: 0, mimeType: file.type });

      try {
        // Step 1: Get presigned upload URL from the chat attachment endpoint
        const result = await requestAttachmentUploadUrl(conversationId, file, authHeaders);
        if (!result) throw new Error('Failed to get upload URL');

        const { uploadURL, uploadTokenId } = result;

        // Step 2: PUT the file directly to GCS
        await fetch(uploadURL, {
          method: 'PUT',
          headers: { 'Content-Type': file.type },
          body: file,
        });

        setPhoto({ localUrl, uploadTokenId, uploading: false, progress: 100 });
      } catch {
        setPhoto((prev) =>
          prev ? { ...prev, uploading: false, error: t('chat.uploadFailed') } : null,
        );
      }
    },
    [conversationId, authHeaders, t],
  );

  const handleSend = useCallback(async () => {
    const body = text.trim();
    if ((!body && !photo) || sending) return;
    if (photo?.uploading) return;
    if (photo && !photo.uploadTokenId && !photo.error) return; // still uploading

    setSending(true);
    try {
      await onSend(body, photo?.uploadTokenId ?? undefined);
      setText('');
      setPhoto(null);
    } finally {
      setSending(false);
    }
  }, [text, photo, sending, onSend]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        handleSend();
      }
    },
    [handleSend],
  );

  const canSend =
    (text.trim().length > 0 || (photo && !photo.uploading && photo.uploadTokenId)) &&
    !sending &&
    !disabled;

  return (
    <div
      ref={composerRef}
      className="fixed left-0 right-0 z-20 bg-background border-t"
      style={{ bottom: 0, paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
    >
      {/* Privacy reminder */}
      <div className="flex items-start gap-2 px-4 pt-2 pb-1">
        <ShieldAlert className="h-3.5 w-3.5 text-amber-500 shrink-0 mt-0.5" />
        <p className="text-[11px] text-muted-foreground leading-snug">
          {t('chat.privacyReminder')}
        </p>
      </div>

      {/* Edit mode banner */}
      {editMode && (
        <div className="flex items-center justify-between px-4 py-1.5 bg-secondary/10 border-b">
          <span className="text-xs font-medium text-secondary">{t('chat.editMessage')}</span>
          <button
            onClick={onCancelEdit}
            className="text-xs text-muted-foreground hover:text-foreground"
          >
            {t('chat.cancelEdit')}
          </button>
        </div>
      )}

      {/* Pending photo preview */}
      {photo && (
        <div className="px-4 pt-2">
          <PhotoAttachmentPreview
            localUrl={photo.localUrl}
            mimeType={photo.mimeType}
            uploading={photo.uploading}
            progress={photo.progress}
            onRemove={() => setPhoto(null)}
            className="max-w-[140px] max-h-[140px]"
            expandable={false}
          />
          {photo.error && <p className="text-xs text-destructive mt-1">{photo.error}</p>}
        </div>
      )}

      {/* Input row */}
      <div className="flex items-end gap-2 px-3 py-2">
        {/* Attach photo button */}
        {!editMode && (
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={disabled || !!photo}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border bg-muted hover:bg-muted/70 transition-colors disabled:opacity-40"
            aria-label={t('chat.attachPhoto')}
          >
            <Paperclip className="h-4 w-4 text-muted-foreground" />
          </button>
        )}
        <input
          ref={fileRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime,video/webm,video/x-m4v"
          className="hidden"
          onChange={handleFileChange}
        />

        {/* Textarea */}
        <div className="flex-1 relative">
          <textarea
            ref={textareaRef}
            value={text}
            onChange={(e) => setText(e.target.value.slice(0, MAX_LENGTH))}
            onKeyDown={handleKeyDown}
            placeholder={t('chat.typeMessage')}
            rows={1}
            disabled={disabled}
            className="w-full resize-none rounded-2xl border bg-muted/40 px-3.5 py-2 text-sm leading-relaxed focus:outline-none focus:ring-2 focus:ring-secondary/30 focus:border-secondary/50 disabled:opacity-50 overflow-hidden"
            style={{ minHeight: 40, maxHeight: 140 }}
          />
          {text.length > MAX_LENGTH * 0.8 && (
            <span className="absolute bottom-2 right-3 text-[10px] text-muted-foreground pointer-events-none">
              {text.length}/{MAX_LENGTH}
            </span>
          )}
        </div>

        {/* Hasi Assist improve */}
        {onImproveWithAssist && text.trim().length > 10 && (
          <button
            type="button"
            onClick={() => onImproveWithAssist(text, (improved) => setText(improved))}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border bg-accent/20 hover:bg-accent/30 text-accent-foreground transition-colors"
            title={t('chat.improveWithAssist')}
          >
            <Sparkles className="h-4 w-4 text-amber-600" />
          </button>
        )}

        {/* Send / Save button */}
        <button
          type="button"
          onClick={handleSend}
          disabled={!canSend}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-secondary text-secondary-foreground hover:bg-secondary/90 transition-colors disabled:opacity-40"
          aria-label={editMode ? t('chat.saveEdit') : t('chat.send')}
        >
          {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
        </button>
      </div>
    </div>
  );
}

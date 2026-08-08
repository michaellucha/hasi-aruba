import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Send, Paperclip, X, Loader2, ShieldAlert, Sparkles, Lock } from 'lucide-react';
import { useI18n } from '@/contexts/i18n-context';
import { useToast } from '@/hooks/use-toast';
import { PhotoAttachmentPreview } from './PhotoAttachmentPreview';
import { requestAttachmentUploadUrl } from '@/lib/chat-hooks';
import type { ChatAction } from './ChatActionMenu';
import { ChatActionMenu } from './ChatActionMenu';
import { VoiceRecorder, MicButton } from './VoiceRecorder';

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
  onSend: (body: string, uploadTokenId?: string, messageType?: string, durationSeconds?: number) => void;
  onImproveWithAssist?: (draft: string, onApprove: (text: string) => void) => void;
  disabled?: boolean;
  /** Initial value — set when editing an existing message */
  initialValue?: string;
  /** When true, shows "Save" mode with a cancel banner */
  editMode?: boolean;
  onCancelEdit?: () => void;
  /** Role of the sender — determines which action menu to show */
  senderRole?: 'customer' | 'provider' | 'admin';
  /** Current job status — passed to the action menu */
  jobStatus?: string | null;
  /** Called when the user picks an action from the action menu */
  onAction?: (action: ChatAction) => void;
  /** When true, composer is in internal-note mode (admin only) */
  isInternalNote?: boolean;
  /**
   * 'marketplace' | 'direct' — passed through to ChatActionMenu.
   * Status-change action is hidden for direct conversations.
   */
  conversationType?: 'marketplace' | 'direct';
  /** Lucha property linked to this assignment — enables "Share Access Details" for admins in direct convs */
  luchaProperty?: { id: string; name: string; address: string; mapLink: string | null } | null;
  /** Map link on the assignment itself — enables "Share Location" for admins */
  assignmentMapLink?: string | null;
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
  senderRole,
  jobStatus,
  onAction,
  isInternalNote = false,
  conversationType = 'marketplace',
  luchaProperty,
  assignmentMapLink,
}: MessageComposerProps) {
  const { t } = useI18n();
  const { toast } = useToast();
  const [text, setText] = useState(initialValue);
  const [sending, setSending] = useState(false);
  const [photo, setPhoto] = useState<PendingPhoto | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingPointerId, setRecordingPointerId] = useState<number>(0);
  const [recordingStartX, setRecordingStartX] = useState(0);
  const [recordingStartY, setRecordingStartY] = useState(0);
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
      await onSend(body, photo?.uploadTokenId ?? undefined, isInternalNote ? 'internal_note' : undefined);
      setText('');
      setPhoto(null);
    } catch (e) {
      toast({
        title: t('chat.failedToSend'),
        description: e instanceof Error ? e.message : String(e),
        variant: 'destructive',
      });
    } finally {
      setSending(false);
    }
  }, [text, photo, sending, onSend, isInternalNote, toast, t]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        handleSend();
      }
    },
    [handleSend],
  );

  const [recordingAutoLock, setRecordingAutoLock] = useState(false);

  const handleMicPointerDown = useCallback((e: React.PointerEvent<HTMLButtonElement>) => {
    setRecordingPointerId(e.pointerId);
    setRecordingStartX(e.clientX);
    setRecordingStartY(e.clientY);
    // On touch devices, skip the hold-to-release gesture and go straight to
    // locked mode so Send / Cancel buttons appear immediately. Pointer capture
    // transfer from the mic button is unreliable on Android.
    setRecordingAutoLock(e.pointerType === 'touch');
    setIsRecording(true);
  }, []);

  const handleVoiceSend = useCallback(
    async (blob: Blob, mimeType: string, durationSeconds: number) => {
      setIsRecording(false);
      if (blob.size === 0) return;
      setSending(true);
      try {
        const ext = mimeType.includes('ogg') ? 'ogg' : mimeType.includes('mp4') ? 'm4a' : 'webm';
        const file = new File([blob], `voice.${ext}`, { type: mimeType });
        const result = await requestAttachmentUploadUrl(conversationId, file, authHeaders);
        if (!result) throw new Error('Failed to get upload URL');

        await fetch(result.uploadURL, {
          method: 'PUT',
          headers: { 'Content-Type': mimeType },
          body: blob,
        });

        await onSend('', result.uploadTokenId, 'voice', durationSeconds);
      } catch (e) {
        toast({
          title: 'Failed to send voice message',
          description: e instanceof Error ? e.message : 'Please try again.',
          variant: 'destructive',
        });
      } finally {
        setSending(false);
      }
    },
    [conversationId, authHeaders, onSend, toast],
  );

  const canSend =
    (text.trim().length > 0 || (photo && !photo.uploading && photo.uploadTokenId)) &&
    !sending &&
    !disabled;

  const showMic = !editMode && text.trim().length === 0 && !photo && !sending;

  const showActionMenu =
    !editMode && (senderRole === 'provider' || senderRole === 'admin') && !!onAction;

  return (
    <div
      ref={composerRef}
      className="shrink-0 z-10 bg-background border-t"
      style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
    >
      {/* Internal note banner */}
      {isInternalNote && (
        <div className="flex items-center gap-2 px-4 py-1.5 bg-amber-50 border-b border-amber-200">
          <Lock className="h-3.5 w-3.5 text-amber-600 shrink-0" />
          <span className="text-xs font-medium text-amber-700">
            INTERNAL NOTE — only visible to admins
          </span>
        </div>
      )}

      {/* Privacy reminder (hidden in internal-note mode or while recording) */}
      {!isInternalNote && !isRecording && (
        <div className="flex items-start gap-2 px-4 pt-2 pb-1">
          <ShieldAlert className="h-3.5 w-3.5 text-amber-500 shrink-0 mt-0.5" />
          <p className="text-[11px] text-muted-foreground leading-snug">
            {t('chat.privacyReminder')}
          </p>
        </div>
      )}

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

      {/* Voice recorder overlay — replaces input row while recording */}
      {isRecording && (
        <VoiceRecorder
          onSend={handleVoiceSend}
          onCancel={() => setIsRecording(false)}
          startPointerId={recordingPointerId}
          startX={recordingStartX}
          startY={recordingStartY}
          autoLock={recordingAutoLock}
        />
      )}

      {/* Input row */}
      <div className={`flex items-end gap-2 px-3 py-2 ${isRecording ? 'hidden' : ''}`}>
        {/* Action menu OR attach-photo button */}
        {!editMode && (
          showActionMenu ? (
            <ChatActionMenu
              senderRole={senderRole as 'provider' | 'admin'}
              jobStatus={jobStatus}
              isInternalNote={isInternalNote}
              onAction={onAction!}
              disabled={disabled}
              conversationType={conversationType}
              luchaProperty={luchaProperty}
              assignmentMapLink={assignmentMapLink}
            />
          ) : (
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              disabled={disabled || !!photo}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border bg-muted hover:bg-muted/70 transition-colors disabled:opacity-40"
              aria-label={t('chat.attachPhoto')}
            >
              <Paperclip className="h-4 w-4 text-muted-foreground" />
            </button>
          )
        )}

        {/* Attach photo button (alongside action menu for provider/admin) */}
        {showActionMenu && !editMode && (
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
            placeholder={isInternalNote ? 'Write an internal note…' : t('chat.typeMessage')}
            rows={1}
            disabled={disabled}
            className={`w-full resize-none rounded-2xl border px-3.5 py-2 text-sm leading-relaxed focus:outline-none focus:ring-2 disabled:opacity-50 overflow-hidden ${
              isInternalNote
                ? 'bg-amber-50 border-amber-200 focus:ring-amber-200/50 italic'
                : 'bg-muted/40 focus:ring-secondary/30 focus:border-secondary/50'
            }`}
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

        {/* Send / Save / Mic button */}
        {showMic && !isInternalNote ? (
          <MicButton onPointerDown={handleMicPointerDown} disabled={disabled} />
        ) : (
          <button
            type="button"
            onClick={handleSend}
            disabled={!canSend}
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors disabled:opacity-40 ${
              isInternalNote
                ? 'bg-amber-500 text-white hover:bg-amber-600'
                : 'bg-secondary text-secondary-foreground hover:bg-secondary/90'
            }`}
            aria-label={editMode ? t('chat.saveEdit') : t('chat.send')}
          >
            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          </button>
        )}
      </div>
    </div>
  );
}

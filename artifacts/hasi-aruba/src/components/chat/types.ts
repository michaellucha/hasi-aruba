/**
 * Chat types — aligned with the serialized message format from chatService.serializeMessage.
 */

export interface ChatMessageAttachment {
  id: string;
  storageKey: string;
  mediaType: string;
  originalFileName: string | null;
  fileSize: number | null;
  /** Duration in seconds — present for voice/audio attachments */
  durationSeconds?: number | null;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  /** Who sent it: customer | provider | system | admin | staff */
  senderType: 'customer' | 'provider' | 'system' | 'admin' | 'staff';
  senderUserId: string | null;
  /** 'text' | 'system' */
  messageType: string;
  /** Text body — null when the message was removed */
  body: string | null;
  removed: boolean;
  edited: boolean;
  editedAt: string | null;
  createdAt: string;
  attachments: ChatMessageAttachment[];
  /** Sender name for a message an organization sent through its API ("Colin · Lucha"); null otherwise */
  senderLabel?: string | null;
  /** Local-only: optimistic messages not yet confirmed by server */
  isOptimistic?: boolean;
  /** Local-only: send status for optimistic messages */
  sendStatus?: 'sending' | 'failed';
}

/** Result returned by conversation discovery endpoints */
export interface DiscoveryResult {
  conversationId: string;
  conversationStatus: 'active' | 'read_only' | 'cancelled' | string;
  /** Provider's invoice-template logo (falling back to profile logo), if any */
  providerLogoUrl?: string | null;
  /** Provider's company/business name (falling back to display name) */
  providerTitle?: string | null;
}

/** Conversation metadata — built locally from discovery result + page context */
export interface Conversation {
  id: string;           // == conversationId from DiscoveryResult
  conversationStatus: string;
  jobTitle?: string | null;
  jobNumber?: string | null;
  jobStatus?: string | null;
  otherParticipant: {
    name: string;
    role: 'customer' | 'provider';
    /** Subtitle shown in the chat header (company name, "Customer", etc.) */
    title?: string;
  };
  unreadCount?: number;
  lastReadAt?: string | null;
  /** Provider logo URL (invoice template → profile → null) — used for chat avatars */
  providerLogoUrl?: string | null;
}

/** One page of messages from GET /api/jobs/:conversationId/messages */
export interface MessagesPage {
  messages: ChatMessage[];
  hasMore: boolean;
  /** ID of the oldest message in this page — use as ?before= to load the next (older) page */
  oldestCursor: string | null;
}

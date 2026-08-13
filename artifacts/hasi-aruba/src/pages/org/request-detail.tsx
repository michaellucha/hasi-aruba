/**
 * /org/requests/:id — Request detail page.
 * Shows org-safe fields, status timeline, media, and embedded conversation.
 */
import { useState, useEffect, useCallback, useRef } from 'react';
import { Link, useParams } from 'wouter';
import { OrgLayout } from '@/components/org/org-layout';
import { useOrgAuth } from '@/contexts/org-auth-context';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Loader2, ArrowLeft, Clock, Building2, AlertCircle,
  MessageSquare, Send, CheckCircle2, MapPin, Calendar,
  User, Phone, FileText, Image as ImageIcon, ExternalLink,
} from 'lucide-react';
import { format, formatDistanceToNow } from 'date-fns';

const API = import.meta.env.BASE_URL.replace(/\/$/, '');

interface OrgAssignment {
  id: string;
  assignmentNumber: string;
  title: string;
  description: string | null;
  status: string;
  propertyName: string | null;
  priority: string | null;
  createdAt: string;
  requestedCompletionDate: string | null;
  appointmentDatetime: string | null;
  mapLink: string | null;
  locationNote: string | null;
  numAcUnits: number | null;
  acDetails: string | null;
  /** Flat JSON string from DB, parsed below */
  mediaJson: string | { key: string; name: string }[] | null;
  progressNotesJson: string | { text: string; createdAt: string }[] | null;
  /** Completion fields returned by toOrgSafeAssignment */
  completionDescription: string | null;
  completionDate: string | null;
  completionImagesJson: string | null;
  completionSubmittedAt: string | null;
  conversationId: string | null;
  categoryId: string | null;
  proofPageUrl: string | null;
}

/** Shape from serializeMessage — no senderName field */
interface OrgMessage {
  id: string;
  senderType: string;
  senderUserId: string | null;
  body: string | null;
  createdAt: string;
  messageType: string;
  removedAt: string | null;
}

const STATUS_COLORS: Record<string, string> = {
  draft: 'bg-gray-50 text-gray-600 border-gray-200',
  invited: 'bg-blue-50 text-blue-700 border-blue-200',
  accepted: 'bg-purple-50 text-purple-700 border-purple-200',
  inspection_scheduled: 'bg-yellow-50 text-yellow-700 border-yellow-200',
  inspection_done: 'bg-yellow-50 text-yellow-700 border-yellow-200',
  quoted: 'bg-orange-50 text-orange-800 border-orange-200',
  quote_accepted: 'bg-teal-50 text-teal-700 border-teal-200',
  quote_declined: 'bg-red-50 text-red-700 border-red-200',
  in_progress: 'bg-blue-50 text-blue-700 border-blue-200',
  provider_marked_complete: 'bg-teal-50 text-teal-700 border-teal-200',
  changes_requested: 'bg-orange-50 text-orange-700 border-orange-200',
  admin_approved: 'bg-green-50 text-green-700 border-green-200',
  ready_for_invoice: 'bg-green-50 text-green-700 border-green-200',
  invoiced: 'bg-green-50 text-green-700 border-green-200',
  completed: 'bg-gray-50 text-gray-500 border-gray-200',
  cancelled: 'bg-red-50 text-red-500 border-red-200',
};

function statusLabel(s: string) {
  const map: Record<string, string> = {
    draft: 'Draft', invited: 'Provider Invited', accepted: 'Provider Accepted',
    inspection_scheduled: 'Inspection Scheduled', inspection_done: 'Inspection Done',
    quoted: 'Quote Sent', quote_accepted: 'Quote Accepted', quote_declined: 'Quote Declined',
    in_progress: 'In Progress', provider_marked_complete: 'Work Complete — Awaiting Review',
    changes_requested: 'Changes Requested', admin_approved: 'Approved',
    ready_for_invoice: 'Ready to Invoice', invoiced: 'Invoiced',
    completed: 'Completed', cancelled: 'Cancelled',
  };
  return map[s] ?? s.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

const STATUS_TIMELINE = [
  { key: 'submitted', label: 'Submitted', statuses: ['draft', 'invited', 'accepted', 'inspection_scheduled', 'inspection_done', 'quoted', 'quote_accepted', 'quote_declined', 'in_progress', 'provider_marked_complete', 'changes_requested', 'admin_approved', 'ready_for_invoice', 'invoiced', 'completed', 'cancelled'] },
  { key: 'in_progress', label: 'In progress', statuses: ['in_progress', 'provider_marked_complete', 'changes_requested', 'admin_approved', 'ready_for_invoice', 'invoiced', 'completed'] },
  { key: 'completed', label: 'Completed', statuses: ['admin_approved', 'ready_for_invoice', 'invoiced', 'completed'] },
];

export default function OrgRequestDetailPage() {
  const { token } = useOrgAuth();
  const params = useParams<{ id: string }>();
  const id = params.id;

  const [assignment, setAssignment] = useState<OrgAssignment | null>(null);
  const [messages, setMessages] = useState<OrgMessage[]>([]);
  const [messageText, setMessageText] = useState('');
  const [sending, setSending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const msgEndRef = useRef<HTMLDivElement>(null);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const authHeaders = { Authorization: `Bearer ${token}` };

  const fetchAssignment = useCallback(async () => {
    const res = await fetch(`${API}/api/org/assignments/${id}`, { headers: authHeaders });
    if (!res.ok) { setNotFound(true); setLoading(false); return; }
    const data = await res.json() as OrgAssignment;
    setAssignment(data);
    setLoading(false);
  }, [id, token]); // eslint-disable-line react-hooks/exhaustive-deps

  const fetchMessages = useCallback(async () => {
    if (!assignment?.conversationId) return;
    const res = await fetch(`${API}/api/org/conversations/${assignment.conversationId}/messages?limit=100`, { headers: authHeaders });
    if (!res.ok) return;
    // API returns a flat array already in chronological order (oldest-first)
    const data = await res.json() as OrgMessage[];
    const list = Array.isArray(data) ? data : [];
    setMessages(list);
  }, [assignment?.conversationId, token]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { void fetchAssignment(); }, [fetchAssignment]);
  useEffect(() => {
    if (!assignment?.conversationId) return;
    void fetchMessages();
    intervalRef.current = setInterval(() => void fetchMessages(), 15_000);
    return () => { if (intervalRef.current) clearInterval(intervalRef.current); };
  }, [fetchMessages]);
  useEffect(() => { msgEndRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages]);

  const sendMessage = async () => {
    if (!messageText.trim() || !assignment?.conversationId) return;
    setSending(true);
    try {
      await fetch(`${API}/api/org/conversations/${assignment.conversationId}/messages`, {
        method: 'POST',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: messageText.trim() }),
      });
      setMessageText('');
      await fetchMessages();
    } finally {
      setSending(false);
    }
  };

  if (loading) {
    return (
      <OrgLayout title="Request">
        <div className="flex justify-center py-24">
          <Loader2 className="h-7 w-7 animate-spin" style={{ color: '#10A6A6' }} />
        </div>
      </OrgLayout>
    );
  }

  if (notFound || !assignment) {
    return (
      <OrgLayout title="Not found">
        <div className="flex flex-col items-center justify-center py-24 gap-4 text-center px-4">
          <AlertCircle className="h-10 w-10 text-muted-foreground/40" />
          <div>
            <p className="font-medium">Request not found</p>
            <p className="text-sm text-muted-foreground mt-1">This request may have been removed or doesn't belong to your organization.</p>
          </div>
          <Link href="/org/requests">
            <Button variant="outline">Back to requests</Button>
          </Link>
        </div>
      </OrgLayout>
    );
  }

  const currentStepIdx = STATUS_TIMELINE.findIndex(s => s.statuses.includes(assignment.status));
  const isCancelled = assignment.status === 'cancelled';
  const isCompleted = ['admin_approved', 'ready_for_invoice', 'invoiced', 'completed'].includes(assignment.status);

  // mediaJson and progressNotesJson are stored as JSON strings in the DB.
  // Parse them safely for rendering.
  const mediaFiles: { key: string; name: string }[] = (() => {
    try {
      if (!assignment.mediaJson) return [];
      if (Array.isArray(assignment.mediaJson)) return assignment.mediaJson as { key: string; name: string }[];
      return JSON.parse(assignment.mediaJson as string) as { key: string; name: string }[];
    } catch { return []; }
  })();

  const progressNotes: { text: string; createdAt: string }[] = (() => {
    try {
      if (!assignment.progressNotesJson) return [];
      if (Array.isArray(assignment.progressNotesJson)) return assignment.progressNotesJson as { text: string; createdAt: string }[];
      return JSON.parse(assignment.progressNotesJson as string) as { text: string; createdAt: string }[];
    } catch { return []; }
  })();

  return (
    <OrgLayout title={`Request ${assignment.assignmentNumber ?? ''}`}>
      <div className="container mx-auto px-4 sm:px-6 max-w-2xl py-6 space-y-5">
        {/* Back + header */}
        <div>
          <Link href="/org/requests" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-3.5 w-3.5" /> All requests
          </Link>
          <div className="flex items-start justify-between gap-3 mt-2">
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                {assignment.assignmentNumber && (
                  <span className="font-mono text-sm font-bold text-muted-foreground">{assignment.assignmentNumber}</span>
                )}
                {assignment.propertyName && (
                  <span className="text-sm text-muted-foreground">· {assignment.propertyName}</span>
                )}
              </div>
              <h1 className="font-display text-xl font-bold mt-1" style={{ color: '#062B4F' }}>
                {assignment.title}
              </h1>
            </div>
            <span className={`inline-flex items-center px-2.5 py-1 rounded-full text-xs font-medium border shrink-0 ${STATUS_COLORS[assignment.status] ?? 'bg-gray-50 text-gray-600 border-gray-200'}`}>
              {statusLabel(assignment.status)}
            </span>
          </div>
        </div>

        {/* Status timeline */}
        {!isCancelled && (
          <Card>
            <CardContent className="p-4">
              <div className="flex items-center gap-0">
                {STATUS_TIMELINE.map((step, idx) => {
                  const done = idx <= currentStepIdx;
                  const isLast = idx === STATUS_TIMELINE.length - 1;
                  return (
                    <div key={step.key} className="flex items-center flex-1">
                      <div className="flex flex-col items-center">
                        <div
                          className={`h-6 w-6 rounded-full flex items-center justify-center text-xs font-bold border-2 transition-colors ${
                            done ? 'border-transparent text-white' : 'border-gray-200 text-gray-400 bg-white'
                          }`}
                          style={done ? { background: '#10A6A6' } : {}}
                        >
                          {done ? <CheckCircle2 className="h-4 w-4" /> : <span>{idx + 1}</span>}
                        </div>
                        <span className={`text-[10px] font-medium mt-1 text-center ${done ? '' : 'text-muted-foreground'}`}
                          style={done ? { color: '#10A6A6' } : {}}>
                          {step.label}
                        </span>
                      </div>
                      {!isLast && (
                        <div className={`flex-1 h-0.5 mb-4 mx-1 ${idx < currentStepIdx ? '' : 'bg-gray-100'}`}
                          style={idx < currentStepIdx ? { background: '#10A6A6' } : {}} />
                      )}
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        )}

        {/* Details */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm">Request details</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <div className="text-xs text-muted-foreground">Submitted</div>
                <div className="font-medium">{format(new Date(assignment.createdAt), 'MMM d, yyyy')}</div>
              </div>
              {assignment.requestedCompletionDate && (
                <div>
                  <div className="text-xs text-muted-foreground">Requested by</div>
                  <div className="font-medium">{format(new Date(assignment.requestedCompletionDate), 'MMM d, yyyy')}</div>
                </div>
              )}
              {assignment.appointmentDatetime && (
                <div>
                  <div className="text-xs text-muted-foreground flex items-center gap-1"><Calendar className="h-3 w-3" /> Appointment</div>
                  <div className="font-medium">{format(new Date(assignment.appointmentDatetime), 'MMM d, yyyy HH:mm')}</div>
                </div>
              )}
              {assignment.priority && (
                <div>
                  <div className="text-xs text-muted-foreground">Priority</div>
                  <div className="font-medium capitalize">{assignment.priority}</div>
                </div>
              )}
            </div>

            {assignment.description && (
              <div>
                <div className="text-xs text-muted-foreground mb-1">Description</div>
                <div className="text-sm bg-muted/40 rounded-lg p-3 whitespace-pre-wrap">{assignment.description}</div>
              </div>
            )}

            {assignment.mapLink && (
              <div className="flex items-start gap-2">
                <MapPin className="h-4 w-4 text-muted-foreground mt-0.5 shrink-0" />
                <div>
                  <a href={assignment.mapLink} target="_blank" rel="noreferrer" className="text-sm underline" style={{ color: '#10A6A6' }}>
                    View on map
                  </a>
                  {assignment.locationNote && (
                    <p className="text-xs text-muted-foreground mt-0.5">{assignment.locationNote}</p>
                  )}
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Progress notes from provider */}
        {progressNotes.length > 0 && (
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">Progress updates</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {progressNotes.map((note, i) => (
                <div key={i} className="flex gap-3">
                  <div className="h-2 w-2 rounded-full mt-2 shrink-0" style={{ background: '#10A6A6' }} />
                  <div>
                    <p className="text-sm">{note.text}</p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {formatDistanceToNow(new Date(note.createdAt), { addSuffix: true })}
                    </p>
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>
        )}

        {/* Completion info + proof link */}
        {isCompleted && (assignment.completionDescription || assignment.completionDate || assignment.proofPageUrl) && (
          <Card>
            <CardContent className="p-4 space-y-3">
              <div className="flex items-start gap-3">
                <CheckCircle2 className="h-5 w-5 text-green-600 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold text-sm text-green-700">Work completed</div>
                  {assignment.completionDescription && (
                    <p className="text-sm mt-1">{assignment.completionDescription}</p>
                  )}
                  {assignment.completionDate && (
                    <p className="text-xs text-muted-foreground mt-1">
                      {format(new Date(assignment.completionDate), 'MMM d, yyyy')}
                    </p>
                  )}
                </div>
              </div>
              {assignment.proofPageUrl && (
                <a
                  href={assignment.proofPageUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between w-full rounded-xl px-4 py-3.5 text-sm font-semibold transition-colors"
                  style={{ background: '#f0fdfc', border: '1.5px solid #10A6A6', color: '#0a7272' }}
                >
                  <span className="flex items-center gap-2.5">
                    <ExternalLink className="h-4 w-4 shrink-0" />
                    View Completion Proof
                  </span>
                  <span className="text-xs font-normal opacity-70">Before &amp; after photos →</span>
                </a>
              )}
            </CardContent>
          </Card>
        )}

        {/* Attachments */}
        {mediaFiles.length > 0 && (
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">Attachments</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-2">
              {mediaFiles.map(f => (
                <a
                  key={f.key}
                  href={`${API}/api/storage/objects/${f.key}`}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-2 text-xs bg-muted hover:bg-muted/80 rounded-lg px-3 py-2 transition-colors"
                >
                  {f.name.match(/\.(jpg|jpeg|png|webp|gif)$/i) ? (
                    <ImageIcon className="h-3.5 w-3.5 text-muted-foreground" />
                  ) : (
                    <FileText className="h-3.5 w-3.5 text-muted-foreground" />
                  )}
                  <span className="truncate max-w-[160px]">{f.name}</span>
                </a>
              ))}
            </CardContent>
          </Card>
        )}

        {/* Embedded conversation */}
        {assignment.conversationId && (
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm flex items-center gap-2">
                <MessageSquare className="h-4 w-4" style={{ color: '#10A6A6' }} />
                Messages
              </CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              {/* Message list */}
              <div className="max-h-[400px] overflow-y-auto px-4 py-3 space-y-3">
                {messages.length === 0 ? (
                  <div className="text-center py-6 text-sm text-muted-foreground">
                    No messages yet. Start the conversation below.
                  </div>
                ) : (
                  messages.map(msg => {
                    // System/status events shown as inline cards
                    if (msg.messageType === 'system_event') {
                      return (
                        <div key={msg.id} className="flex justify-center">
                          <div className="inline-flex items-center gap-2 text-xs text-muted-foreground bg-muted rounded-full px-3 py-1">
                            <span>{msg.body}</span>
                          </div>
                        </div>
                      );
                    }
                    const isOrg = msg.senderType === 'org_user';
                    return (
                      <div key={msg.id} className={`flex flex-col ${isOrg ? 'items-end' : 'items-start'}`}>
                        <div className={`max-w-[80%] rounded-2xl px-3 py-2 text-sm ${
                          isOrg
                            ? 'text-white'
                            : 'bg-muted text-foreground'
                        }`} style={isOrg ? { background: '#10A6A6' } : {}}>
                          {msg.body}
                        </div>
                        <div className="flex items-center gap-1.5 mt-0.5 text-[10px] text-muted-foreground">
                          {!isOrg && (
                            <span className="font-medium">HASI</span>
                          )}
                          <span>{formatDistanceToNow(new Date(msg.createdAt), { addSuffix: true })}</span>
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={msgEndRef} />
              </div>

              {/* Message input */}
              <div className="border-t px-4 py-3 flex gap-2">
                <Input
                  value={messageText}
                  onChange={e => setMessageText(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void sendMessage(); } }}
                  placeholder="Type a message…"
                  className="flex-1 h-10"
                  disabled={sending}
                />
                <Button
                  size="icon"
                  disabled={sending || !messageText.trim()}
                  onClick={() => void sendMessage()}
                  style={{ background: '#10A6A6' }}
                  className="h-10 w-10 shrink-0"
                >
                  {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                </Button>
              </div>
            </CardContent>
          </Card>
        )}
      </div>
    </OrgLayout>
  );
}

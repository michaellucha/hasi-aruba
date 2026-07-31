import { useState, useEffect, useCallback } from 'react';
import { AdminLayout } from '@/components/admin-layout';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card } from '@/components/ui/card';
import { useAuth } from '@/contexts/auth-context';
import { Loader2, FileSearch, ChevronDown, ChevronRight, Search } from 'lucide-react';

interface AuditLog {
  id: string;
  actor: string;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string | null;
  description: string;
  metadata: string | null; // JSON string
  createdAt: string;
}

const ROLE_STYLES: Record<string, string> = {
  admin:    'bg-purple-50 text-purple-700 border-purple-200',
  staff:    'bg-blue-50 text-blue-700 border-blue-200',
  system:   'bg-gray-100 text-gray-600 border-gray-200',
  provider: 'bg-amber-50 text-amber-700 border-amber-200',
};

function RoleBadge({ role }: { role: string }) {
  return (
    <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium border ${ROLE_STYLES[role] ?? 'bg-gray-100 text-gray-600 border-gray-200'}`}>
      {role}
    </span>
  );
}

function ActionBadge({ action }: { action: string }) {
  return (
    <code className="text-xs bg-muted px-1.5 py-0.5 rounded font-mono whitespace-nowrap">
      {action}
    </code>
  );
}

function MetadataRow({ metadata }: { metadata: string }) {
  let parsed: unknown;
  let pretty = metadata;
  try {
    parsed = JSON.parse(metadata);
    pretty = JSON.stringify(parsed, null, 2);
  } catch {
    // leave as raw string
  }
  return (
    <pre className="text-xs bg-muted/60 rounded-lg p-4 overflow-auto max-h-48 font-mono leading-relaxed whitespace-pre-wrap break-words">
      {pretty}
    </pre>
  );
}

const PAGE_SIZE = 50;

export default function AdminAuditLogsPage() {
  const { token } = useAuth();
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const fetchLogs = useCallback(async (p: number) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/audit-logs?page=${p}&limit=${PAGE_SIZE}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = await res.json();
        setLogs(data.logs ?? []);
        setTotal(data.total ?? 0);
      }
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => { fetchLogs(page); }, [page, fetchLogs]);

  const toggleExpanded = (id: string) => {
    setExpanded(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  // Client-side filter on the current page
  const q = filter.trim().toLowerCase();
  const filtered = q
    ? logs.filter(l =>
        l.actor.toLowerCase().includes(q) ||
        l.action.toLowerCase().includes(q) ||
        l.description.toLowerCase().includes(q) ||
        l.entityType.toLowerCase().includes(q) ||
        (l.entityId ?? '').toLowerCase().includes(q) ||
        l.actorRole.toLowerCase().includes(q)
      )
    : logs;

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <AdminLayout>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h1 className="font-display text-3xl font-bold">Audit Logs</h1>
            <p className="text-muted-foreground text-sm mt-1">
              {total.toLocaleString()} total events
            </p>
          </div>
        </div>

        {/* Filter */}
        <div className="relative max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
          <Input
            value={filter}
            onChange={e => setFilter(e.target.value)}
            placeholder="Filter by actor, action, entity…"
            className="pl-9"
          />
        </div>

        {/* Table */}
        {loading ? (
          <div className="flex items-center justify-center py-16">
            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
          </div>
        ) : filtered.length === 0 ? (
          <div className="text-center py-16">
            <FileSearch className="h-12 w-12 text-muted-foreground mx-auto mb-4" />
            <p className="text-muted-foreground font-medium">
              {q ? 'No matching events on this page' : 'No audit events yet'}
            </p>
          </div>
        ) : (
          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b bg-muted/40">
                    <th className="w-6 px-3 py-3" />
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground whitespace-nowrap">Timestamp</th>
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">Actor</th>
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">Role</th>
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">Action</th>
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">Entity</th>
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">Description</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {filtered.map(log => (
                    <>
                      <tr
                        key={log.id}
                        className="hover:bg-muted/20 transition-colors cursor-pointer"
                        onClick={() => log.metadata ? toggleExpanded(log.id) : undefined}
                      >
                        <td className="px-3 py-3 text-center text-muted-foreground">
                          {log.metadata ? (
                            expanded.has(log.id)
                              ? <ChevronDown className="h-3.5 w-3.5" />
                              : <ChevronRight className="h-3.5 w-3.5" />
                          ) : null}
                        </td>
                        <td className="px-4 py-3 text-muted-foreground whitespace-nowrap text-xs">
                          {new Date(log.createdAt).toLocaleString()}
                        </td>
                        <td className="px-4 py-3 max-w-[180px]">
                          <span className="truncate block text-xs font-mono" title={log.actor}>
                            {log.actor}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <RoleBadge role={log.actorRole} />
                        </td>
                        <td className="px-4 py-3">
                          <ActionBadge action={log.action} />
                        </td>
                        <td className="px-4 py-3 text-xs text-muted-foreground whitespace-nowrap">
                          <span className="font-medium text-foreground">{log.entityType}</span>
                          {log.entityId && (
                            <span className="ml-1.5 font-mono">
                              {log.entityId.length > 12 ? `${log.entityId.slice(0, 12)}…` : log.entityId}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-muted-foreground max-w-[300px]">
                          <span className="block truncate" title={log.description}>
                            {log.description}
                          </span>
                        </td>
                      </tr>
                      {expanded.has(log.id) && log.metadata && (
                        <tr key={`${log.id}-meta`} className="bg-muted/20">
                          <td colSpan={7} className="px-6 py-3">
                            <MetadataRow metadata={log.metadata} />
                          </td>
                        </tr>
                      )}
                    </>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        {/* Pagination */}
        {totalPages > 1 && !q && (
          <div className="flex items-center justify-between text-sm">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage(p => Math.max(1, p - 1))}
              disabled={page === 1 || loading}
            >
              Previous
            </Button>
            <span className="text-muted-foreground">Page {page} of {totalPages}</span>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPage(p => Math.min(totalPages, p + 1))}
              disabled={page === totalPages || loading}
            >
              Next
            </Button>
          </div>
        )}
        {q && total > PAGE_SIZE && (
          <p className="text-xs text-muted-foreground text-center">
            Filtering within page {page} of {totalPages}. Clear the filter and paginate to search other pages.
          </p>
        )}
      </div>
    </AdminLayout>
  );
}

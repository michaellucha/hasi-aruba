export interface OrgMe {
  id: string;
  name: string;
  email: string;
  orgRole: string;
  orgName: string | null;
}

export interface OrgAssignment {
  id: string;
  assignmentNumber: string | null;
  title: string;
  status: string;
  propertyName: string | null;
  priority: string | null;
  createdAt: string;
  requestedCompletionDate: string | null;
  appointmentDatetime?: string | null;
  categoryName?: string | null;
  completionDate?: string | null;
  completionDescription?: string | null;
  agreedAmount?: number | null;
  description?: string | null;
}

export interface OrgAssignmentSummary {
  counts: {
    open: number;
    waiting: number;
    scheduled: number;
    inProgress: number;
    completed: number;
  };
  recentlyCompleted: OrgAssignment[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

function nonNegativeCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : null;
}

function normalizeAssignment(value: unknown): OrgAssignment | null {
  if (!isRecord(value)) return null;
  const id = stringOrNull(value.id);
  const title = stringOrNull(value.title);
  const status = stringOrNull(value.status);
  const createdAt = stringOrNull(value.createdAt);
  if (!id || !title || !status || !createdAt || Number.isNaN(Date.parse(createdAt))) {
    return null;
  }
  return {
    id,
    assignmentNumber: stringOrNull(value.assignmentNumber),
    title,
    status,
    propertyName: stringOrNull(value.propertyName),
    priority: stringOrNull(value.priority),
    createdAt,
    requestedCompletionDate: stringOrNull(value.requestedCompletionDate),
    appointmentDatetime: stringOrNull(value.appointmentDatetime),
    categoryName: stringOrNull(value.categoryName),
    completionDate: stringOrNull(value.completionDate),
    completionDescription: stringOrNull(value.completionDescription),
    agreedAmount: typeof value.agreedAmount === 'number' ? value.agreedAmount : null,
    description: stringOrNull(value.description),
  };
}

export function normalizeOrgMe(value: unknown): OrgMe | null {
  if (!isRecord(value)) return null;
  const id = stringOrNull(value.id);
  const name = stringOrNull(value.name);
  const email = stringOrNull(value.email);
  const orgRole = stringOrNull(value.orgRole) ?? stringOrNull(value.role);
  if (!id || !name || !email || !orgRole) return null;
  return {
    id,
    name,
    email,
    orgRole,
    orgName: stringOrNull(value.orgName),
  };
}

export function normalizeOrgSummary(value: unknown): OrgAssignmentSummary | null {
  if (!isRecord(value) || !isRecord(value.counts)) return null;
  const open = nonNegativeCount(value.counts.open);
  const waiting = nonNegativeCount(value.counts.waiting);
  const scheduled = nonNegativeCount(value.counts.scheduled);
  const inProgress = nonNegativeCount(value.counts.inProgress);
  const completed = nonNegativeCount(value.counts.completed);
  if ([open, waiting, scheduled, inProgress, completed].some((count) => count === null)) {
    return null;
  }

  const recentlyCompleted = Array.isArray(value.recentlyCompleted)
    ? value.recentlyCompleted
        .map(normalizeAssignment)
        .filter((assignment): assignment is OrgAssignment => assignment !== null)
    : [];

  return {
    counts: {
      open: open!,
      waiting: waiting!,
      scheduled: scheduled!,
      inProgress: inProgress!,
      completed: completed!,
    },
    recentlyCompleted,
  };
}
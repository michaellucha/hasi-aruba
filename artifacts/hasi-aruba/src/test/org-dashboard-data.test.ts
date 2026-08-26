import { describe, expect, it } from 'vitest';
import { normalizeOrgMe, normalizeOrgSummary } from '../lib/org-dashboard-data';

describe('organization dashboard response validation', () => {
  it('accepts the current organization dashboard API shapes', () => {
    expect(normalizeOrgMe({
      id: 'org-user-1',
      name: 'Test Manager',
      email: 'manager@example.com',
      role: 'manager',
      orgName: 'Test Organization',
    })).toMatchObject({ id: 'org-user-1', orgRole: 'manager' });

    expect(normalizeOrgSummary({
      counts: { open: 1, waiting: 2, scheduled: 3, inProgress: 4, completed: 5 },
      recentlyCompleted: [],
    })?.counts.completed).toBe(5);
  });

  it('rejects a successful response with the wrong summary shape', () => {
    expect(normalizeOrgSummary([])).toBeNull();
    expect(normalizeOrgSummary({ counts: null })).toBeNull();
    expect(normalizeOrgSummary({ counts: { open: 1 } })).toBeNull();
  });

  it('filters malformed completed assignments instead of crashing render', () => {
    const result = normalizeOrgSummary({
      counts: { open: 1, waiting: 0, scheduled: 0, inProgress: 0, completed: 2 },
      recentlyCompleted: [
        {
          id: 'assignment-1',
          title: 'Valid assignment',
          status: 'completed',
          createdAt: '2026-08-26T12:00:00.000Z',
        },
        {
          id: 'assignment-2',
          title: 'Invalid date',
          status: 'completed',
          createdAt: 'not-a-date',
        },
      ],
    });

    expect(result?.recentlyCompleted).toHaveLength(1);
    expect(result?.recentlyCompleted[0].id).toBe('assignment-1');
  });
});
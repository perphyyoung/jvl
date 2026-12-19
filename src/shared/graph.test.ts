import { describe, expect, it } from 'vitest';
import { computeGraphRows } from './graph';
import type { JjLogEntry } from './types';

function entry(changeId: string, parents: string[]): JjLogEntry {
  return {
    commit_id: `${changeId}-commit`,
    change_id: changeId,
    description: changeId,
    author: { name: 'a', email: 'a@b.c', timestamp: '2026-01-01T00:00:00+08:00' },
    committer: { name: 'a', email: 'a@b.c', timestamp: '2026-01-01T00:00:00+08:00' },
    parents: parents.map((change_id) => ({ commit_id: `${change_id}-commit`, change_id })),
    bookmarks: [],
  };
}

describe('computeGraphRows', () => {
  it('keeps a linear history in one lane', () => {
    const rows = computeGraphRows([entry('a', ['b']), entry('b', ['c']), entry('c', [])]);
    expect(rows.map((row) => row.lane)).toEqual([0, 0, 0]);
    expect(rows.map((row) => row.columns)).toEqual([1, 1, 1]);
    expect(rows[0].parentLanes).toEqual([0]);
  });

  it('opens extra lanes for merge parents and closes them at the parent row', () => {
    const rows = computeGraphRows([
      entry('m', ['a', 'b']),
      entry('a', ['base']),
      entry('b', ['base']),
      entry('base', []),
    ]);
    expect(rows[0].lane).toBe(0);
    expect(rows[0].parentLanes).toEqual([0, 1]);
    expect(rows[0].columns).toBe(2);
    expect(rows[1].lane).toBe(0);
    expect(rows[2].lane).toBe(1);
    expect(rows[3].lane).toBe(0);
  });

  it('opens a new lane for a head not expected by previous rows', () => {
    const rows = computeGraphRows([entry('a', ['p']), entry('side', ['p']), entry('p', [])]);
    expect(rows[0].lane).toBe(0);
    expect(rows[1].lane).toBe(1);
    expect(rows[2].lane).toBe(0);
  });
});

import { describe, expect, it } from 'vitest';
import { sortRepos } from './sort-repos';
import type { RepoRow } from './types';

function row(partial: Partial<RepoRow> & { root: string; name: string }): RepoRow {
  return {
    conflictCount: 0,
    isFocused: false,
    ...partial,
  };
}

describe('sortRepos', () => {
  const rows = [
    row({ root: '/b', name: 'beta', changeCount: 1, conflictCount: 0, lastCommitAt: '2026-01-02T00:00:00Z' }),
    row({ root: '/a', name: 'alpha', changeCount: 3, conflictCount: 1, lastCommitAt: '2026-01-01T00:00:00Z' }),
    row({ root: '/c', name: 'gamma', changeCount: undefined, conflictCount: 0 }),
  ];

  it('defaults to name ascending and stays stable on ties', () => {
    const same = [row({ root: '/1', name: 'same' }), row({ root: '/2', name: 'same' })];
    expect(sortRepos(same, 'name').map((item) => item.root)).toEqual(['/1', '/2']);
    expect(sortRepos(rows, 'name').map((item) => item.name)).toEqual(['alpha', 'beta', 'gamma']);
  });

  it('orders by change count, recent commit and conflicts', () => {
    expect(sortRepos(rows, 'changeCount').map((item) => item.name)).toEqual(['alpha', 'beta', 'gamma']);
    expect(sortRepos(rows, 'recentCommit').map((item) => item.name)).toEqual(['beta', 'alpha', 'gamma']);
    expect(sortRepos(rows, 'conflicts').map((item) => item.name)[0]).toBe('alpha');
  });

  it('workspace order keeps incoming order', () => {
    expect(sortRepos(rows, 'workspace').map((item) => item.name)).toEqual(['beta', 'alpha', 'gamma']);
  });
});

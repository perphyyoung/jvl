import type { RepoRow, RepoSortKey } from './types';

export const REPO_SORT_KEYS: readonly RepoSortKey[] = [
  'workspace',
  'name',
  'nameDesc',
  'recentCommit',
  'changeCount',
  'conflicts',
];

export const REPO_SORT_LABELS: Record<RepoSortKey, string> = {
  workspace: 'Workspace Order',
  name: 'Name (A to Z)',
  nameDesc: 'Name (Z to A)',
  recentCommit: 'Recent Commit',
  changeCount: 'Change Count',
  conflicts: 'Conflicts First',
};

export const REPO_SORT_SHORT_LABELS: Record<RepoSortKey, string> = {
  workspace: 'Workspace',
  name: 'Name A→Z',
  nameDesc: 'Name Z→A',
  recentCommit: 'Recent commit',
  changeCount: 'Changes',
  conflicts: 'Conflicts',
};

export const DEFAULT_REPO_SORT: RepoSortKey = 'name';

export function isRepoSortKey(value: unknown): value is RepoSortKey {
  return typeof value === 'string' && (REPO_SORT_KEYS as readonly string[]).includes(value);
}

function timestamp(value: string | undefined): number {
  if (!value) {
    return Number.NEGATIVE_INFINITY;
  }
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? Number.NEGATIVE_INFINITY : parsed;
}

function nameOf(row: RepoRow): string {
  return row.name.toLowerCase();
}

export function sortRepos<T extends RepoRow>(repos: readonly T[], key: RepoSortKey): T[] {
  const indexed = repos.map((repo, index) => ({ repo, index }));
  const byOrder = (a: { index: number }, b: { index: number }): number => a.index - b.index;

  indexed.sort((a, b) => {
    const left = a.repo;
    const right = b.repo;
    switch (key) {
      case 'name':
        return nameOf(left).localeCompare(nameOf(right)) || byOrder(a, b);
      case 'nameDesc':
        return nameOf(right).localeCompare(nameOf(left)) || byOrder(a, b);
      case 'recentCommit':
        return timestamp(right.lastCommitAt) - timestamp(left.lastCommitAt) || byOrder(a, b);
      case 'changeCount':
        return (
          (right.changeCount ?? 0) - (left.changeCount ?? 0) ||
          nameOf(left).localeCompare(nameOf(right)) ||
          byOrder(a, b)
        );
      case 'conflicts': {
        const leftHas = left.conflictCount > 0 ? 1 : 0;
        const rightHas = right.conflictCount > 0 ? 1 : 0;
        return rightHas - leftHas || byOrder(a, b);
      }
      default:
        return byOrder(a, b);
    }
  });

  return indexed.map((entry) => entry.repo);
}

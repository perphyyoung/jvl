export const COMMIT_DETAILS_SCHEME = 'jvl-commit';
export const COMMIT_DETAILS_AUTHORITY = 'commit';

export interface CommitDetailsTarget {
  changeId: string;
  repoRoot: string;
}

export function buildCommitDetailsFragment(target: CommitDetailsTarget): string {
  return new URLSearchParams({ changeId: target.changeId, repoRoot: target.repoRoot }).toString();
}

export function parseCommitDetailsFragment(fragment: string): CommitDetailsTarget | undefined {
  const params = new URLSearchParams(fragment);
  const changeId = params.get('changeId') ?? '';
  const repoRoot = params.get('repoRoot') ?? '';
  if (!changeId || !repoRoot) {
    return undefined;
  }
  return { changeId, repoRoot };
}

export function resolveCommitDetailsDraft(
  draft: string | undefined,
  persisted: string | undefined,
  nextPersisted: string,
): string {
  const dirty = draft !== undefined && persisted !== undefined && draft !== persisted;
  return dirty && draft !== undefined ? draft : nextPersisted;
}

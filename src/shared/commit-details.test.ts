import { describe, expect, it } from 'vitest';
import { buildCommitDetailsFragment, parseCommitDetailsFragment, resolveCommitDetailsDraft } from './commit-details';
import { CommitDetailsMessageSchema } from './schemas';

describe('commit details URI fragment', () => {
  it('round trips changeId and repoRoot', () => {
    const fragment = buildCommitDetailsFragment({ changeId: 'abc123', repoRoot: 'D:\\repo\\demo' });
    expect(parseCommitDetailsFragment(fragment)).toEqual({ changeId: 'abc123', repoRoot: 'D:\\repo\\demo' });
  });

  it('rejects missing fields', () => {
    expect(parseCommitDetailsFragment('')).toBeUndefined();
    expect(parseCommitDetailsFragment('changeId=abc')).toBeUndefined();
    expect(parseCommitDetailsFragment('repoRoot=D%3A%5Crepo')).toBeUndefined();
  });
});

describe('resolveCommitDetailsDraft', () => {
  it('uses next persisted when not dirty', () => {
    expect(resolveCommitDetailsDraft('old', 'old', 'new')).toBe('new');
  });

  it('keeps dirty draft', () => {
    expect(resolveCommitDetailsDraft('edited', 'old', 'new')).toBe('edited');
  });

  it('uses next persisted when no previous state', () => {
    expect(resolveCommitDetailsDraft(undefined, undefined, 'new')).toBe('new');
  });
});

describe('CommitDetailsMessageSchema', () => {
  it('accepts valid messages', () => {
    expect(CommitDetailsMessageSchema.safeParse({ type: 'ready' }).success).toBe(true);
    expect(CommitDetailsMessageSchema.safeParse({ type: 'draft', payload: { description: 'x' } }).success).toBe(true);
    expect(CommitDetailsMessageSchema.safeParse({ type: 'save', payload: { description: 'x' } }).success).toBe(true);
    expect(CommitDetailsMessageSchema.safeParse({ type: 'revert' }).success).toBe(true);
    expect(
      CommitDetailsMessageSchema.safeParse({ type: 'openFile', payload: { path: 'a.txt', status: 'modified' } })
        .success,
    ).toBe(true);
  });

  it('rejects invalid messages', () => {
    expect(CommitDetailsMessageSchema.safeParse({ type: 'save' }).success).toBe(false);
    expect(CommitDetailsMessageSchema.safeParse({ type: 'openFile', payload: {} }).success).toBe(false);
    expect(CommitDetailsMessageSchema.safeParse({ type: 'unknown' }).success).toBe(false);
  });
});

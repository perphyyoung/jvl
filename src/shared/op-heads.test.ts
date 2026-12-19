import { describe, expect, it } from 'vitest';
import { composeOpHeadsVersion, isStaleSnapshot } from './op-heads';

describe('composeOpHeadsVersion', () => {
  it('sorts and joins names', () => {
    expect(composeOpHeadsVersion(['b', '', 'a'])).toBe('a,b');
    expect(composeOpHeadsVersion([])).toBe('');
  });
});

describe('isStaleSnapshot', () => {
  it('only reports stale when both versions are known and differ', () => {
    expect(isStaleSnapshot('v1', 'v2')).toBe(true);
    expect(isStaleSnapshot('v1', 'v1')).toBe(false);
    expect(isStaleSnapshot(undefined, 'v2')).toBe(false);
    expect(isStaleSnapshot('v1', '')).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import {
  buildLineHistoryLink,
  findAnnotation,
  formatHoverMarkdown,
  formatLineBlameText,
  formatRelativeTime,
  formatUncommittedHoverMarkdown,
  isUncommittedLine,
  lineBlameCacheKey,
  parseAnnotationOutput,
  type LineAnnotation,
} from './line-blame';

/** Fixed clock: relative labels must be deterministic in tests. */
const NOW = Date.parse('2026-11-08T12:00:00Z');
const minutesAgo = (n: number): number => NOW - n * 60_000;
const daysAgo = (n: number): number => NOW - n * 86_400_000;
const seconds = (ms: number): string => String(Math.floor(ms / 1000));

describe('parseAnnotationOutput', () => {
  it('parses tab-separated annotate rows with an absolute committer time', () => {
    const day = seconds(daysAgo(1));
    const output = [
      `1\tabcdef123456\tabcdef12\tpy\t${day}\tinitial commit`,
      `2\tabcdef123456\tabcdef12\tpy\t${day}\tinitial commit`,
      `3\t999999999999\t99999999\talice\t${seconds(minutesAgo(120))}\tfix upload`,
    ].join('\n');

    expect(parseAnnotationOutput(output)).toEqual([
      {
        line: 1,
        commitId: 'abcdef123456',
        shortCommitId: 'abcdef12',
        author: 'py',
        timestamp: daysAgo(1),
        summary: 'initial commit',
      },
      {
        line: 2,
        commitId: 'abcdef123456',
        shortCommitId: 'abcdef12',
        author: 'py',
        timestamp: daysAgo(1),
        summary: 'initial commit',
      },
      {
        line: 3,
        commitId: '999999999999',
        shortCommitId: '99999999',
        author: 'alice',
        timestamp: minutesAgo(120),
        summary: 'fix upload',
      },
    ]);
  });

  it('skips malformed rows', () => {
    const output = [
      'not-a-number\tabc\tdef\tauthor\tago\tsummary',
      '',
      '2\tabc\t\t\t\t',
      `3\txyz\txyz\tbob\t${seconds(daysAgo(3))}\tdone`,
    ].join('\n');

    const annotations = parseAnnotationOutput(output);
    expect(annotations).toHaveLength(2);
    expect(annotations[0]).toMatchObject({ line: 2, commitId: 'abc', timestamp: 0, summary: '' });
    expect(annotations[1]).toMatchObject({ line: 3, author: 'bob', timestamp: daysAgo(3), summary: 'done' });
  });

  it('derives a short id when the template omits it', () => {
    const annotations = parseAnnotationOutput(`1\t0123456789abcdef\t\tauthor\t${seconds(NOW)}\tsummary`);
    expect(annotations[0].shortCommitId).toBe('01234567');
  });

  it('returns an empty array for empty output', () => {
    expect(parseAnnotationOutput('')).toEqual([]);
  });
});

describe('formatRelativeTime', () => {
  it('matches jj log wording across buckets', () => {
    const at = (secondsAgo: number) => NOW - secondsAgo * 1000;
    expect(formatRelativeTime(at(10), NOW)).toBe('just now');
    expect(formatRelativeTime(at(60), NOW)).toBe('1 minute ago');
    expect(formatRelativeTime(at(13 * 60), NOW)).toBe('13 minutes ago');
    expect(formatRelativeTime(at(3600), NOW)).toBe('1 hour ago');
    expect(formatRelativeTime(at(2 * 3600), NOW)).toBe('2 hours ago');
    expect(formatRelativeTime(at(86_400), NOW)).toBe('1 day ago');
    expect(formatRelativeTime(at(2 * 86_400), NOW)).toBe('2 days ago');
    expect(formatRelativeTime(at(8 * 86_400), NOW)).toBe('1 week ago');
    expect(formatRelativeTime(at(31 * 86_400), NOW)).toBe('1 month ago');
    expect(formatRelativeTime(at(400 * 86_400), NOW)).toBe('1 year ago');
  });

  it('returns an empty label for an unknown timestamp', () => {
    expect(formatRelativeTime(0, NOW)).toBe('');
  });
});

describe('formatLineBlameText', () => {
  const annotation: LineAnnotation = {
    line: 1,
    commitId: 'abcdef123456',
    shortCommitId: 'abcdef12',
    author: 'py',
    timestamp: daysAgo(1),
    summary: 'fix upload stack',
  };

  it('renders author, relative time and summary', () => {
    expect(formatLineBlameText(annotation, { now: NOW })).toBe('py · 1 day ago · fix upload stack');
  });

  it('omits empty parts', () => {
    expect(formatLineBlameText({ ...annotation, timestamp: 0 }, { now: NOW })).toBe('py · fix upload stack');
    expect(formatLineBlameText({ ...annotation, summary: '' }, { now: NOW })).toBe('py · 1 day ago');
  });

  it('truncates long text', () => {
    const text = formatLineBlameText(
      { ...annotation, author: 'a'.repeat(50), summary: 'b'.repeat(50) },
      { maxLength: 20, now: NOW },
    );
    expect(text).toHaveLength(20);
    expect(text?.endsWith('…')).toBe(true);
  });

  it('renders Uncommitted for a working-copy line', () => {
    expect(formatLineBlameText(annotation, { uncommitted: true })).toBe('Uncommitted');
  });

  it('returns undefined without an annotation', () => {
    expect(formatLineBlameText(undefined)).toBeUndefined();
  });
});

describe('hover markdown', () => {
  const annotation: LineAnnotation = {
    line: 1,
    commitId: 'e7169b517724fe374d04cb5633c987e80b608f70',
    shortCommitId: 'e7169b51',
    author: 'py',
    timestamp: daysAgo(1),
    summary: 'feat: 默认本地化运行并收敛刷新链路',
  };
  const link = '[Line History](command:jvl.lineHistory?x)';

  it('keeps author, time and link on one line, then the summary', () => {
    const markdown = formatHoverMarkdown(annotation, { lineHistoryLink: link, now: NOW });

    expect(markdown.startsWith(`**py** · 1 day ago · ${link}\n\n`)).toBe(true);
    expect(markdown).toContain('feat: 默认本地化运行并收敛刷新链路');
    expect(markdown).not.toContain('py@pc.com');
    expect(markdown).not.toContain('e7169b517724fe374d04cb5633c987e80b608f70');
  });

  it('omits the link when none is provided', () => {
    expect(formatHoverMarkdown(annotation, { now: NOW })).toBe(
      '**py** · 1 day ago\n\nfeat: 默认本地化运行并收敛刷新链路',
    );
  });

  it('shows a placeholder when the commit has no message', () => {
    expect(formatHoverMarkdown({ ...annotation, summary: '' }, { now: NOW })).toBe(
      '**py** · 1 day ago\n\n(no commit message)',
    );
  });

  it('puts the link before the uncommitted notice and keeps a header-less fallback', () => {
    expect(formatUncommittedHoverMarkdown(link)).toBe(`${link}\n\n> ⚠️ **Uncommitted changes**`);
    expect(formatUncommittedHoverMarkdown()).toBe('> ⚠️ **Uncommitted changes**');
  });
});

describe('lookup helpers', () => {
  const annotation: LineAnnotation = {
    line: 2,
    commitId: 'wc-commit',
    shortCommitId: 'wc-commi',
    author: 'py',
    timestamp: NOW,
    summary: '',
  };

  it('matches the working-copy commit id', () => {
    expect(isUncommittedLine(annotation, 'wc-commit')).toBe(true);
    expect(isUncommittedLine(annotation, 'other')).toBe(false);
    expect(isUncommittedLine(annotation, undefined)).toBe(false);
  });

  it('finds annotations by 0-based line and ignores out-of-range lines', () => {
    const list = [{ ...annotation, line: 1 }, annotation];
    expect(findAnnotation(list, 1)?.line).toBe(2);
    expect(findAnnotation(list, 2)).toBeUndefined();
    expect(findAnnotation(list, -1)).toBeUndefined();
    expect(findAnnotation(undefined, 0)).toBeUndefined();
  });

  it('includes the working-copy commit in the cache key', () => {
    const a = lineBlameCacheKey('root', 'root/a.txt', '1:2', 'wc1');
    const b = lineBlameCacheKey('root', 'root/a.txt', '1:2', 'wc2');
    expect(a).toBe('root|root/a.txt|1:2|wc1');
    expect(a).not.toBe(b);
  });

  it('encodes root, path and line into a command link', () => {
    const link = buildLineHistoryLink('D:\\repo', 'src/a.ts', 4);
    expect(link).toContain('[Line History](command:jvl.lineHistory?');
    const encoded = link.slice(link.indexOf('?') + 1, -1);
    expect(JSON.parse(decodeURIComponent(encoded))).toEqual({ root: 'D:\\repo', path: 'src/a.ts', line: 4 });
  });
});

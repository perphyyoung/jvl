import { describe, expect, it } from 'vitest';
import { buildBufferToCommitLineMap } from './line-map';

describe('buildBufferToCommitLineMap', () => {
  it('maps lines when lines were inserted above', () => {
    const map = buildBufferToCommitLineMap(['a', 'b', 'c'], ['x', 'y', 'a', 'b', 'c']);
    expect(map.get(2)).toBe(0);
    expect(map.get(3)).toBe(1);
    expect(map.get(4)).toBe(2);
    expect(map.size).toBe(3);
  });

  it('maps lines when lines were removed above', () => {
    const map = buildBufferToCommitLineMap(['x', 'y', 'a', 'b'], ['a', 'b']);
    expect(map.get(0)).toBe(2);
    expect(map.get(1)).toBe(3);
  });

  it('leaves rewritten lines unmapped', () => {
    const map = buildBufferToCommitLineMap(['a', 'b', 'c'], ['a', 'B', 'c']);
    expect(map.get(0)).toBe(0);
    expect(map.has(1)).toBe(false);
    expect(map.get(2)).toBe(2);
  });

  it('maps unchanged prefix when lines were appended', () => {
    const map = buildBufferToCommitLineMap(['a'], ['a', 'b', 'c']);
    expect(map.get(0)).toBe(0);
    expect(map.size).toBe(1);
  });

  it('handles an empty committed file', () => {
    expect(buildBufferToCommitLineMap([], ['a', 'b']).size).toBe(0);
  });

  it('maps lines when the buffer uses CRLF and the commit stores LF', () => {
    const map = buildBufferToCommitLineMap(['a', 'b', 'c'], ['a\r', 'b\r', 'c\r']);
    expect(map.size).toBe(3);
    expect(map.get(1)).toBe(1);
  });

  it('maps lines when the buffer uses LF and the commit stores CRLF', () => {
    const map = buildBufferToCommitLineMap(['a\r', 'b\r', 'c\r'], ['a', 'b', 'c']);
    expect(map.size).toBe(3);
    expect(map.get(1)).toBe(1);
  });

  it('maps unchanged lines in a file with mixed line endings', () => {
    const map = buildBufferToCommitLineMap(['a', 'b', 'c', 'd'], ['a', 'b\r', 'c', 'd\r']);
    expect(map.size).toBe(4);
    expect(map.get(3)).toBe(3);
  });

  it('maps lines when only one side ends with a newline', () => {
    const map = buildBufferToCommitLineMap(['a', 'b', ''], ['a', 'b']);
    expect(map.get(1)).toBe(1);
  });

  it('maps identical files one to one', () => {
    const lines = ['a', 'b', 'c', 'd'];
    const map = buildBufferToCommitLineMap(lines, lines);
    for (let line = 0; line < lines.length; line++) {
      expect(map.get(line)).toBe(line);
    }
  });
});

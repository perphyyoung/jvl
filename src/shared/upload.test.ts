import { describe, expect, it } from 'vitest';
import { DEFAULT_UPLOAD_COMMAND, parseUploadCommand, resolveUploadRevision } from './upload';

describe('upload helpers', () => {
  it('parses upload command', () => {
    expect(parseUploadCommand(undefined)).toEqual({ subcommand: 'git', args: ['push'] });
    expect(parseUploadCommand('')).toEqual({ subcommand: 'git', args: ['push'] });
    expect(parseUploadCommand(`  ${DEFAULT_UPLOAD_COMMAND} --remote origin `)).toEqual({
      subcommand: 'git',
      args: ['push', '--remote', 'origin'],
    });
  });

  it('resolves upload revision', () => {
    expect(resolveUploadRevision('abc', undefined)).toBe('abc');
    expect(resolveUploadRevision('@', { is_empty: false, bookmarks: [] })).toBe('@');
    expect(resolveUploadRevision('@', { is_empty: true, bookmarks: [] })).toBe('@-');
    expect(resolveUploadRevision('@', { is_empty: true, bookmarks: [{ name: 'feat' }] })).toBe('@');
  });
});

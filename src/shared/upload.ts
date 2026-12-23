import type { JjLogEntry } from './types';

export const DEFAULT_UPLOAD_COMMAND = 'git push';
export const UPLOAD_TIMEOUT_MS = 10 * 60 * 1000;

export function parseUploadCommand(command: string | undefined): { subcommand: string; args: string[] } {
  const trimmed = (command ?? '').trim() || DEFAULT_UPLOAD_COMMAND;
  const [subcommand, ...args] = trimmed.split(/\s+/);
  return { subcommand: subcommand ?? 'git', args };
}

export function resolveUploadRevision(
  revision: string,
  currentEntry: Pick<JjLogEntry, 'is_empty' | 'bookmarks'> | undefined,
): string {
  if (revision !== '@') {
    return revision;
  }
  if (currentEntry?.is_empty && (currentEntry.bookmarks ?? []).length === 0) {
    return '@-';
  }
  return '@';
}

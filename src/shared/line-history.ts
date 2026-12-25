export interface LineHistoryPayload {
  root?: string;
  /** Repo-relative path. */
  path?: string;
  /** Absolute path, as provided by the editor context menu. */
  fileName?: string;
  /** 1-based line. */
  line?: number;
  /** 0-based line, as provided by the editor context menu. */
  lineNumber?: number;
}

/**
 * Normalizes the shapes a command can receive: hover link `{root,path,line}`, editor
 * context `{fileName,lineNumber}`, or no argument (command palette -> active editor).
 */
export function normalizeLineHistoryPayload(
  arg: unknown,
  fallback: { fileName?: string; lineNumber?: number } = {},
): LineHistoryPayload | undefined {
  const payload: LineHistoryPayload = {};
  if (arg && typeof arg === 'object') {
    const record = arg as Record<string, unknown>;
    const fsPath = typeof record.fsPath === 'string' ? record.fsPath : undefined;
    const scheme = typeof record.scheme === 'string' ? record.scheme : undefined;
    const isUriLike = fsPath !== undefined && scheme !== undefined;
    if (isUriLike) {
      if (scheme === 'file' && fsPath) {
        payload.fileName = fsPath;
      }
    } else {
      if (typeof record.root === 'string' && record.root) {
        payload.root = record.root;
      }
      if (typeof record.path === 'string' && record.path) {
        payload.path = record.path;
      }
      if (typeof record.fileName === 'string' && record.fileName) {
        payload.fileName = record.fileName;
      }
    }
    if (typeof record.line === 'number' && Number.isInteger(record.line) && record.line > 0) {
      payload.line = record.line;
    }
    if (typeof record.lineNumber === 'number' && Number.isInteger(record.lineNumber) && record.lineNumber >= 0) {
      payload.lineNumber = record.lineNumber;
    }
  }
  if (!payload.fileName && !payload.path && fallback.fileName) {
    payload.fileName = fallback.fileName;
  }
  if (payload.line === undefined && payload.lineNumber === undefined && fallback.lineNumber !== undefined) {
    payload.lineNumber = fallback.lineNumber;
  }
  return payload.fileName || payload.path ? payload : undefined;
}

/** One commit in a line's history, as reported by `git log -L`. */
export interface LineHistoryEntry {
  /** Full commit id (git sha, identical to jj's commit id). */
  sha: string;
  author: string;
  /** Author date in ISO-8601. */
  date: string;
  /** First line of the commit message. */
  summary: string;
  /** What the tracked line looked like in this commit (undefined when unparsable). */
  text?: string;
}

/** Upper bound for one query. */
export const LINE_HISTORY_MAX_ENTRIES = 200;

/** Field separator used in `--format`; unlikely to appear in commit metadata. */
export const LINE_HISTORY_FIELD_SEPARATOR = '\u0000';

/**
 * Builds the `git log -L` invocation. The start revision is an explicit commit id so
 * repositories without a checkout (non-colocated jj) work too.
 */
export function buildLineHistoryArgs(options: {
  gitDir: string;
  filePath: string;
  /** 1-based line number. */
  line: number;
  startSha: string;
  limit?: number;
}): string[] {
  return [
    `--git-dir=${options.gitDir}`,
    'log',
    '-L',
    `${options.line},${options.line}:${options.filePath}`,
    '--format=%H%x00%an%x00%aI%x00%s',
    '-n',
    String(options.limit ?? LINE_HISTORY_MAX_ENTRIES),
    options.startSha,
  ];
}

/** Parses the `--format` output; malformed lines are ignored. */
export function parseLineHistoryOutput(stdout: string): LineHistoryEntry[] {
  const entries: LineHistoryEntry[] = [];
  for (const line of stdout.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) {
      continue;
    }
    const parts = trimmed.split(LINE_HISTORY_FIELD_SEPARATOR);
    if (parts.length < 4) {
      continue;
    }
    const [sha, author, date, ...summary] = parts;
    entries.push({ sha, author, date, summary: summary.join(LINE_HISTORY_FIELD_SEPARATOR) });
  }
  return entries;
}

/** Short id used in the UI, long enough to stay recognizable in this branch. */
export function shortSha(sha: string): string {
  return sha.slice(0, 8);
}

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
const DETAIL_LIMIT = 100;
const COMMIT_SHA = /^[0-9a-f]{7,40}$/;

/** One line for the history row: the tracked line's text, clipped. */
export function clipDetail(text: string, limit: number = DETAIL_LIMIT): string {
  const singleLine = text.replace(/\r$/, '');
  return singleLine.length > limit ? `${singleLine.slice(0, limit - 1)}…` : singleLine;
}

/**
 * Extracts the tracked line's text per commit from the same `git log -L` output.
 * Parsing failures only cost the detail row, never the list.
 */
export function extractLineTexts(stdout: string, startLine: number): Map<string, string> {
  const texts = new Map<string, string>();
  let line = startLine;

  const commits = stdout.split('\n');
  let i = 0;
  while (i < commits.length) {
    const header = commits[i];
    const parts = header.split(LINE_HISTORY_FIELD_SEPARATOR);
    if (parts.length < 4 || !COMMIT_SHA.test(parts[0])) {
      i++;
      continue;
    }
    const sha = parts[0];
    i++;

    let oldNo = 0;
    let newNo = 0;
    let pending: number[] = [];
    let text: string | undefined;
    let parentLine: number | undefined;

    for (; i < commits.length; i++) {
      const raw = commits[i];
      const nextParts = raw.split(LINE_HISTORY_FIELD_SEPARATOR);
      if (nextParts.length >= 4 && COMMIT_SHA.test(nextParts[0])) {
        break;
      }
      const hunk = HUNK_HEADER.exec(raw);
      if (hunk) {
        oldNo = Number(hunk[1]);
        newNo = Number(hunk[3]);
        pending = [];
        continue;
      }
      if (raw.startsWith('\\')) {
        continue;
      }
      const kind = raw[0];
      if (kind === ' ') {
        if (newNo === line && text === undefined) {
          text = raw.slice(1);
          parentLine = oldNo;
        }
        oldNo++;
        newNo++;
        pending = [];
      } else if (kind === '-') {
        pending.push(oldNo);
        oldNo++;
      } else if (kind === '+') {
        if (newNo === line && text === undefined) {
          text = raw.slice(1);
          parentLine = pending[0];
        }
        newNo++;
      }
    }

    if (text !== undefined) {
      texts.set(sha, text);
    }
    if (parentLine !== undefined) {
      line = parentLine;
    }
  }

  return texts;
}

/** One annotated line as reported by `jj file annotate`. */
export interface LineAnnotation {
  /** 1-based line number inside the file. */
  line: number;
  /** Full commit id of the commit that last touched the line. */
  commitId: string;
  /** Abbreviated commit id, used in the hover tooltip only. */
  shortCommitId: string;
  /** Author name. */
  author: string;
  /** Committer time in epoch milliseconds (matching `jj log`). */
  timestamp: number;
  /** First line of the commit description. */
  summary: string;
}

export interface FormatLineBlameOptions {
  /** Hard limit for the rendered text (default 100 characters). */
  maxLength?: number;
  /** The line was modified in the working copy and has no committed state yet. */
  uncommitted?: boolean;
  /** Clock used for the relative time (defaults to `Date.now()`, injectable for tests). */
  now?: number;
}

export interface HoverMarkdownOptions {
  lineHistoryLink?: string;
  now?: number;
}

const DEFAULT_MAX_LENGTH = 100;

/**
 * Parses `jj file annotate -T '<line>\t<commit>\t<short>\t<author>\t<epoch>\t<summary>'`.
 * Malformed lines are skipped so a partially rendered template never breaks the view.
 */
export function parseAnnotationOutput(output: string): LineAnnotation[] {
  const annotations: LineAnnotation[] = [];
  for (const raw of output.split('\n')) {
    if (!raw) {
      continue;
    }
    const [lineText, commitId, shortCommitId, author, epochSeconds, summary] = raw.split('\t');
    const line = Number.parseInt(lineText ?? '', 10);
    if (!Number.isFinite(line) || line < 1 || !commitId) {
      continue;
    }
    const seconds = Number.parseInt(epochSeconds ?? '', 10);
    annotations.push({
      line,
      commitId,
      shortCommitId: shortCommitId || commitId.slice(0, 8),
      author: author ?? '',
      timestamp: Number.isFinite(seconds) ? seconds * 1000 : 0,
      summary: summary ?? '',
    });
  }
  return annotations;
}

/** Formats an epoch timestamp the way `jj log` does ("13 minutes ago"). */
export function formatRelativeTime(timestamp: number, now: number = Date.now()): string {
  if (!timestamp) {
    return '';
  }
  const seconds = Math.max(0, Math.floor((now - timestamp) / 1000));
  if (seconds < 45) {
    return 'just now';
  }
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'} ago`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
  }
  const days = Math.floor(hours / 24);
  if (days < 7) {
    return `${days} ${days === 1 ? 'day' : 'days'} ago`;
  }
  if (days < 30) {
    const weeks = Math.floor(days / 7);
    return `${weeks} ${weeks === 1 ? 'week' : 'weeks'} ago`;
  }
  if (days < 365) {
    const months = Math.floor(days / 30);
    return `${months} ${months === 1 ? 'month' : 'months'} ago`;
  }
  const years = Math.floor(days / 365);
  return `${years} ${years === 1 ? 'year' : 'years'} ago`;
}

/** Builds the single-line blame text rendered at the end of the editor line. */
export function formatLineBlameText(
  annotation: LineAnnotation | undefined,
  options: FormatLineBlameOptions = {},
): string | undefined {
  if (!annotation) {
    return undefined;
  }
  if (options.uncommitted) {
    return 'Uncommitted';
  }
  const maxLength = options.maxLength ?? DEFAULT_MAX_LENGTH;
  const ago = formatRelativeTime(annotation.timestamp, options.now);
  const text = [annotation.author, ago, annotation.summary].filter((part) => part.length > 0).join(' · ');
  if (!text) {
    return undefined;
  }
  return text.length > maxLength ? `${text.slice(0, Math.max(0, maxLength - 1))}…` : text;
}

function annotationHeader(annotation: LineAnnotation, now: number): string {
  const ago = formatRelativeTime(annotation.timestamp, now);
  const author = annotation.author ? `**${annotation.author}**` : '';
  if (author && ago) {
    return `${author} · ${ago}`;
  }
  return author || ago;
}

/** Builds the Markdown tooltip for a committed line. */
export function formatHoverMarkdown(annotation: LineAnnotation, options: HoverMarkdownOptions = {}): string {
  const headerParts = [annotationHeader(annotation, options.now ?? Date.now()), options.lineHistoryLink].filter(
    (part): part is string => Boolean(part),
  );
  const message = annotation.summary.trim() || '(no commit message)';
  return [headerParts.join(' · '), '', message].join('\n').replace(/^\n+/, '');
}

/** Builds the Markdown tooltip for a line changed in the working copy. */
export function formatUncommittedHoverMarkdown(lineHistoryLink?: string): string {
  const notice = '> ⚠️ **Uncommitted changes**';
  return lineHistoryLink ? `${lineHistoryLink}\n\n${notice}` : notice;
}

/**
 * True when the annotation belongs to the working-copy commit, i.e. the line was modified
 * after the last commit. `jj file annotate -r @` attributes such lines to `@`.
 */
export function isUncommittedLine(annotation: LineAnnotation, workingCopyCommitId: string | undefined): boolean {
  return !!workingCopyCommitId && annotation.commitId === workingCopyCommitId;
}

/** Finds the annotation for a 0-based editor line. */
export function findAnnotation(
  annotations: readonly LineAnnotation[] | undefined,
  zeroBasedLine: number,
): LineAnnotation | undefined {
  if (!annotations || annotations.length === 0) {
    return undefined;
  }
  const target = zeroBasedLine + 1;
  if (target < 1 || target > annotations.length) {
    return undefined;
  }
  const candidate = annotations[target - 1];
  return candidate?.line === target ? candidate : annotations.find((entry) => entry.line === target);
}

/**
 * Cache key including a signature of the file content (`jj file annotate` reads the file
 * on disk, so an unsaved edit must not invalidate the annotations) and the working-copy
 * commit id (new commits / bookmark advances swap `@` without touching the document, so
 * the annotations must be re-read).
 */
export function lineBlameCacheKey(
  repoRoot: string,
  fsPath: string,
  contentSignature: string | number,
  workingCopyCommitId: string | undefined,
): string {
  return `${repoRoot}|${fsPath}|${contentSignature}|${workingCopyCommitId ?? ''}`;
}

/** Command link shown in the hover header. */
export function buildLineHistoryLink(root: string, relativePath: string, line: number): string {
  const args = encodeURIComponent(JSON.stringify({ root, path: relativePath, line }));
  return `[Line History](command:jvl.lineHistory?${args})`;
}

import { execFile } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { composeOpHeadsVersion, isStaleSnapshot } from '../shared/op-heads';
import { getLogger } from './logger';
import { JjBookmarkSchema, JjLogEntrySchema } from '../shared/schemas';
import {
  BOOKMARK_SCHEMA,
  buildLogTemplate,
  LOG_ENTRY_WITHOUT_CHANGES_SCHEMA,
  LOG_ENTRY_WITH_CHANGES_SCHEMA,
} from '../shared/jj-template';
import { parseAnnotationOutput, type LineAnnotation } from '../shared/line-blame';
import { UPLOAD_TIMEOUT_MS } from '../shared/upload';
import type { JjBookmark, JjLogEntry } from '../shared/types';

export interface JjClientOptions {
  binaryPath?: string;
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
}

function execFileAsync(
  file: string,
  args: readonly string[],
  options: { cwd: string; env: NodeJS.ProcessEnv; timeout: number },
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      file,
      [...args],
      {
        cwd: options.cwd,
        env: options.env,
        timeout: options.timeout,
        maxBuffer: 100 * 1024 * 1024,
        encoding: 'utf8',
        windowsHide: true,
      },
      (error, stdout, stderr) => {
        if (error) {
          const combined = [stderr?.trim(), stdout?.trim()].filter(Boolean).join('\n');
          reject(new Error(combined || error.message));
          return;
        }
        resolve({ stdout: stdout ?? '', stderr: stderr ?? '' });
      },
    );
  });
}

export class JjClient {
  private readonly binaryPath: string;
  private readonly timeoutMs: number;
  private readonly env: NodeJS.ProcessEnv;

  constructor(
    public readonly root: string,
    options: JjClientOptions = {},
  ) {
    this.binaryPath = options.binaryPath || 'jj';
    this.timeoutMs = options.timeoutMs ?? 120_000;
    const noOpEditor = process.platform === 'win32' ? 'cmd.exe /c exit 0' : 'true';
    this.env = {
      ...(options.env ?? process.env),
      JJ_EDITOR: noOpEditor,
      EDITOR: noOpEditor,
    };
  }

  private async run(
    args: readonly string[],
    options: { ignoreWorkingCopy?: boolean; trim?: boolean; timeoutMs?: number } = {},
  ): Promise<string> {
    const globalArgs = [
      '--config',
      'ui.color="never"',
      '--config',
      'ui.paginate="never"',
      '--config',
      'ui.log-word-wrap=false',
    ];
    if (options.ignoreWorkingCopy) {
      globalArgs.push('--ignore-working-copy');
    }
    const result = await execFileAsync(this.binaryPath, [...globalArgs, ...args], {
      cwd: this.root,
      env: this.env,
      timeout: options.timeoutMs ?? this.timeoutMs,
    });
    return options.trim === false ? result.stdout : result.stdout.trim();
  }

  private parseJsonLine(line: string): unknown {
    const start = line.indexOf('{');
    return JSON.parse(start >= 0 ? line.slice(start) : line);
  }

  private parseLogEntries(output: string): JjLogEntry[] {
    return output
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .map((line) => JjLogEntrySchema.parse(this.parseJsonLine(line)));
  }

  async status(): Promise<void> {
    await this.run(['status']);
  }

  async getLog(revision: string, limit: number | undefined, includeChanges: boolean): Promise<JjLogEntry[]> {
    const template = buildLogTemplate(
      includeChanges ? LOG_ENTRY_WITH_CHANGES_SCHEMA : LOG_ENTRY_WITHOUT_CHANGES_SCHEMA,
    );
    const args = ['log', '--no-graph', '-T', template, '-r', revision];
    if (limit !== undefined && limit > 0) {
      args.push('-n', String(limit));
    }
    const output = await this.run(args, { ignoreWorkingCopy: true });
    return this.parseLogEntries(output);
  }

  async getCurrentEntry(): Promise<JjLogEntry | undefined> {
    const entries = await this.getLog('@', 1, true);
    return entries[0];
  }

  async getAncestors(depth: number): Promise<JjLogEntry[]> {
    const limit = depth > 0 ? depth + 1 : undefined;
    return this.getLog('(::@ & mutable())', limit, true);
  }

  async getLogEntries(remoteDepth: number, limit: number): Promise<JjLogEntry[]> {
    const revision = remoteDepth > 0 ? `mutable() | ancestors(parents(roots(mutable())), ${remoteDepth})` : 'mutable()';
    return this.getLog(revision, limit > 0 ? limit : undefined, false);
  }

  async getBookmarks(): Promise<JjBookmark[]> {
    const template = buildLogTemplate(BOOKMARK_SCHEMA);
    const output = await this.run(['bookmark', 'list', '-T', template, '--all-remotes'], {
      ignoreWorkingCopy: true,
    });
    return output
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .map((line) => JjBookmarkSchema.parse(this.parseJsonLine(line)));
  }

  async moveBookmark(name: string, revision: string): Promise<void> {
    await this.run(['bookmark', 'set', name, '-r', revision, '--allow-backwards']);
  }

  async advanceBookmark(revision: string): Promise<void> {
    await this.run(['bookmark', 'advance', '--to', revision]);
  }

  async upload(subcommand: string, args: readonly string[], revision: string): Promise<void> {
    await this.run([subcommand, ...args, '-r', revision], { timeoutMs: UPLOAD_TIMEOUT_MS });
  }

  async getUnpushedCount(): Promise<number | undefined> {
    try {
      const bookmarks = await this.getBookmarks();
      if (!bookmarks.some((bookmark) => bookmark.remote)) {
        return undefined;
      }
      const output = await this.run(
        ['log', '--no-graph', '-r', 'remote_bookmarks()..@ ~ @', '-n', '100', '-T', 'commit_id ++ "\\n"'],
        { ignoreWorkingCopy: true },
      );
      return output.split('\n').filter((line) => line.trim().length > 0).length;
    } catch (err: unknown) {
      getLogger().debug(`[jj] unpushed count failed in ${this.root}: ${String(err)}`);
      return undefined;
    }
  }

  async commit(message: string): Promise<void> {
    await this.run(['commit', '-m', message]);
  }

  async describe(message: string): Promise<void> {
    await this.run(['describe', '-m', message]);
  }

  async describeRevision(revision: string, message: string): Promise<void> {
    await this.run(['describe', '-r', revision, '-m', message]);
  }

  async restore(paths: readonly string[], options: { changesIn?: string } = {}): Promise<void> {
    if (paths.length === 0) {
      return;
    }
    const args = ['restore'];
    if (options.changesIn) {
      args.push('--changes-in', options.changesIn);
    }
    args.push('--', ...paths);
    await this.run(args);
  }

  async squashRevision(options: {
    revision: string;
    into?: string;
    paths?: readonly string[];
    useDestinationMessage?: boolean;
    message?: string;
  }): Promise<void> {
    const args = ['squash'];
    if (options.into) {
      args.push('--from', options.revision, '--into', options.into);
    } else {
      args.push('-r', options.revision);
    }
    if (options.useDestinationMessage) {
      args.push('-u');
    }
    if (options.message) {
      args.push('-m', options.message);
    }
    const paths = options.paths ?? [];
    if (paths.length > 0) {
      args.push('--', ...paths);
    }
    await this.run(args);
  }

  async getChildren(revision = '@'): Promise<string[]> {
    const output = await this.run(['log', '-r', `children(${revision})`, '--no-graph', '-T', 'change_id ++ "\\n"'], {
      ignoreWorkingCopy: true,
    });
    return output
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
  }

  async absorb(): Promise<void> {
    await this.run(['absorb']);
  }

  async abandon(revision: string): Promise<void> {
    await this.run(['abandon', revision]);
  }

  async edit(revision: string): Promise<void> {
    await this.run(['edit', revision]);
  }

  async undo(): Promise<void> {
    await this.run(['undo']);
  }

  async redo(): Promise<void> {
    await this.run(['redo']);
  }

  async newChange(): Promise<void> {
    await this.run(['new']);
  }

  async newChild(revision: string): Promise<void> {
    await this.run(['new', revision]);
  }

  async squashFile(revision: string, filePath: string, placement: 'above' | 'below'): Promise<void> {
    const placementFlag = placement === 'above' ? '--insert-after' : '--insert-before';
    await this.run(['squash', '--from', revision, placementFlag, revision, '--keep-emptied', '--', filePath]);
  }

  async fileUntrack(paths: readonly string[]): Promise<void> {
    if (paths.length === 0) {
      return;
    }
    await this.run(['file', 'untrack', '--', ...paths]);
  }

  async getFileContent(revision: string, filePath: string): Promise<string> {
    if (revision === 'empty') {
      return '';
    }
    return this.run(['file', 'show', '-r', revision, '--', filePath], {
      ignoreWorkingCopy: true,
      trim: false,
    });
  }

  async getWorkingCopyCommitId(): Promise<string | undefined> {
    try {
      const output = await this.run(['log', '--no-graph', '-r', '@', '-T', 'commit_id', '-n', '1'], {
        ignoreWorkingCopy: true,
      });
      const id = output.trim();
      return id || undefined;
    } catch (err: unknown) {
      getLogger().debug(`[jj] working copy id failed in ${this.root}: ${String(err)}`);
      return undefined;
    }
  }

  async getCommitDescription(commitId: string): Promise<string | undefined> {
    try {
      const output = await this.run(['log', '--no-graph', '-r', commitId, '-T', 'description'], {
        ignoreWorkingCopy: true,
      });
      const description = output.trim();
      return description || undefined;
    } catch (err: unknown) {
      getLogger().debug(`[jj] commit description failed for ${commitId} in ${this.root}: ${String(err)}`);
      return undefined;
    }
  }

  async getFileDiff(revision: string, filePath: string): Promise<string | undefined> {
    try {
      const output = await this.run(['diff', '--git', '-r', revision, '--', filePath], {
        ignoreWorkingCopy: true,
      });
      return output.trim() ? output : undefined;
    } catch (err: unknown) {
      getLogger().debug(`[jj] file diff failed ${filePath}@${revision} in ${this.root}: ${String(err)}`);
      return undefined;
    }
  }

  async annotateFile(
    filePath: string,
    revision = '@',
    lineRange?: { from: number; to: number },
  ): Promise<LineAnnotation[] | undefined> {
    const record =
      'line_number ++ "\\t" ++ commit.commit_id() ++ "\\t" ++ commit.commit_id().short() ++ "\\t" ++ commit.author().name() ++ "\\t" ++ commit.committer().timestamp().format("%s") ++ "\\t" ++ commit.description().first_line() ++ "\\n"';
    const template = lineRange
      ? `if(line_number >= ${lineRange.from} && line_number <= ${lineRange.to}, ${record}, "")`
      : record;
    try {
      const output = await this.run(['file', 'annotate', '-r', revision, '-T', template, '--', filePath], {
        ignoreWorkingCopy: revision !== '@',
      });
      const annotations = parseAnnotationOutput(output);
      return annotations.length > 0 ? annotations : undefined;
    } catch (err: unknown) {
      getLogger().debug(`[jj] annotate failed ${filePath}@${revision} in ${this.root}: ${String(err)}`);
      return undefined;
    }
  }

  private async getHeadsDir(): Promise<string> {
    const jjRepo = path.join(this.root, '.jj', 'repo');
    try {
      const stat = await fs.stat(jjRepo);
      if (stat.isFile()) {
        const relative = (await fs.readFile(jjRepo, 'utf8')).trim();
        const store = path.resolve(path.dirname(jjRepo), relative);
        return path.join(store, 'op_heads', 'heads');
      }
    } catch (err: unknown) {
      getLogger().debug(`[jj] read repo store failed in ${this.root}: ${String(err)}`);
    }
    return path.join(jjRepo, 'op_heads', 'heads');
  }

  async getOpHeadsVersion(): Promise<string> {
    try {
      const names = await fs.readdir(await this.getHeadsDir());
      return composeOpHeadsVersion(names);
    } catch (err: unknown) {
      getLogger().debug(`[jj] read op_heads failed in ${this.root}: ${String(err)}`);
      return '';
    }
  }
}

export function isSnapshotStale(captured: string, current: string): boolean {
  return isStaleSnapshot(captured, current);
}

export async function isJjRepository(root: string): Promise<boolean> {
  try {
    await fs.access(path.join(root, '.jj', 'working_copy', 'type'));
    return true;
  } catch (err: unknown) {
    getLogger().debug(`[jj] not a repository ${root}: ${String(err)}`);
    return false;
  }
}

export async function writeIgnoreRules(root: string, paths: readonly string[], folder?: string): Promise<void> {
  const ignorePath = path.join(root, '.gitignore');
  let content = '';
  try {
    content = await fs.readFile(ignorePath, 'utf8');
  } catch (err: unknown) {
    getLogger().debug(`[jj] read .gitignore failed in ${root}: ${String(err)}`);
    content = '';
  }
  const existing = new Set(content.split(/\r?\n/).map((line) => line.trim()));
  const rules: string[] = [];
  const add = (rule: string) => {
    if (!existing.has(rule)) {
      existing.add(rule);
      rules.push(rule);
    }
  };
  for (const filePath of paths) {
    const entry = filePath
      .replace(/\\/g, '/')
      .replace(/^\.?\//, '')
      .replace(/\/+$/, '');
    if (entry) {
      add(`/${entry}`);
    }
  }
  if (folder) {
    const entry = folder
      .replace(/\\/g, '/')
      .replace(/^\.?\//, '')
      .replace(/\/+$/, '');
    if (entry) {
      add(`/${entry}/`);
    }
  }
  if (rules.length === 0) {
    return;
  }
  const separator = content.length > 0 && !content.endsWith('\n') ? '\n' : '';
  await fs.writeFile(ignorePath, `${content}${separator}${rules.join('\n')}\n`, 'utf8');
}

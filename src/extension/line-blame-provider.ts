import path from 'node:path';
import * as vscode from 'vscode';
import {
  buildLineHistoryLink,
  findAnnotation,
  formatHoverMarkdown,
  formatLineBlameText,
  formatUncommittedHoverMarkdown,
  isUncommittedLine,
  lineBlameCacheKey,
  parseUnifiedDiff,
  pickLineChange,
  type DiffChunkLike,
  type LineAnnotation,
  type LineChange,
} from '../shared/line-blame';
import { buildBufferToCommitLineMap } from '../shared/line-map';
import { getLogger } from './logger';
import type { RepositoryManager, RepoState } from './repository-manager';

const DECORATION_COLOR = 'var(--vscode-editorCodeLens-foreground, rgba(153, 153, 153, 0.9))';
const MAX_TEXT_LENGTH = 120;
const MAX_CACHED_FILES = 64;
const WORKING_COPY_TTL_MS = 1000;
const ANNOTATION_WINDOW_LINES = 1000;
const RETRY_DELAY_MS = 300;
const RELATIVE_LABEL_INTERVAL_MS = 60_000;
const DEFAULT_DELAY_MS = 150;
const DEFAULT_DOCUMENT_DELAY_MS = 400;
const DEFAULT_MAX_FILE_LINES = 5000;
const CONFIG_SECTION = 'jvl';
const LINE_BLAME_CONFIG_PREFIX = 'lineBlame';
const LINE_HISTORY_COMMAND = 'jvl.lineHistory';
const LINE_BLAME_CONFIG_SECTION = `${CONFIG_SECTION}.${LINE_BLAME_CONFIG_PREFIX}`;
const TRUSTED_COMMANDS = [LINE_HISTORY_COMMAND];

interface HoverEntry {
  line: number;
  resolve: () => Promise<string>;
}

interface RenderedEntry {
  line: number;
  annotation: LineAnnotation;
  uncommitted: boolean;
}

/**
 * GitLens-style current-line blame: whenever the cursor settles on a line, the commit
 * that last touched it is rendered at the end of that line.
 */
export class LineBlameProvider implements vscode.Disposable {
  private readonly _decoration: vscode.TextEditorDecorationType;
  private readonly _disposables: vscode.Disposable[] = [];
  private readonly _cache = new Map<string, LineAnnotation[] | undefined>();
  private readonly _detailsCache = new Map<string, string | undefined>();
  private readonly _parentCache = new Map<string, LineAnnotation[] | undefined>();
  private readonly _diffCache = new Map<string, readonly DiffChunkLike[] | undefined>();
  private readonly _contentCache = new Map<string, string[] | undefined>();
  private readonly _hoverByUri = new Map<string, HoverEntry>();
  private readonly _rendered = new Map<string, RenderedEntry>();
  private _timer: ReturnType<typeof setTimeout> | undefined;
  private _retryTimer: ReturnType<typeof setTimeout> | undefined;
  private _agoTimer: ReturnType<typeof setInterval> | undefined;
  private _workingCopy: { root: string; id: string | undefined; at: number } | undefined;
  private _lastTarget: { uri: string; version: number; line: number } | undefined;
  private _requestId = 0;
  private _disposed = false;

  constructor(private readonly _manager: RepositoryManager) {
    this._decoration = vscode.window.createTextEditorDecorationType({
      after: {
        color: DECORATION_COLOR,
        fontStyle: 'italic',
        margin: '0 0 0 2em',
      },
      rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed,
    });

    this._disposables.push(
      vscode.languages.registerHoverProvider(
        { scheme: 'file' },
        {
          provideHover: (document, position) => this._provideHover(document, position),
        },
      ),
      vscode.window.onDidChangeTextEditorSelection((event) => this._schedule(event.textEditor, 'selection')),
      vscode.window.onDidChangeActiveTextEditor((editor) => {
        this._clearAll();
        if (editor) {
          this._schedule(editor, 'selection');
        }
      }),
      vscode.workspace.onDidChangeTextDocument((event) => {
        const repo = this._manager.getRepoForFile(event.document.uri.fsPath);
        if (!repo) {
          return;
        }
        const relativePath = path.relative(repo.root, event.document.uri.fsPath).replace(/\\/g, '/');
        const validRelative =
          relativePath && !relativePath.startsWith('..') && !path.isAbsolute(relativePath) ? relativePath : undefined;
        this._invalidate(event.document.uri.fsPath, validRelative);
        for (const editor of vscode.window.visibleTextEditors) {
          if (editor.document.uri.toString() !== event.document.uri.toString()) {
            continue;
          }
          this._clearEditor(editor);
          this._schedule(editor, 'document');
        }
      }),
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (!event.affectsConfiguration(LINE_BLAME_CONFIG_SECTION)) {
          return;
        }
        this._clearAll();
        const editor = vscode.window.activeTextEditor;
        if (editor) {
          this._schedule(editor, 'selection');
        }
      }),
    );

    if (vscode.window.activeTextEditor) {
      this._schedule(vscode.window.activeTextEditor, 'selection');
    }
    this._agoTimer = setInterval(() => this._refreshRelativeLabels(), RELATIVE_LABEL_INTERVAL_MS);
  }

  dispose(): void {
    this._disposed = true;
    this._requestId++;
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = undefined;
    }
    if (this._retryTimer) {
      clearTimeout(this._retryTimer);
      this._retryTimer = undefined;
    }
    if (this._agoTimer) {
      clearInterval(this._agoTimer);
      this._agoTimer = undefined;
    }
    this._clearAll();
    for (const disposable of this._disposables) {
      disposable.dispose();
    }
    this._disposables.length = 0;
    this._decoration.dispose();
    this._cache.clear();
    this._detailsCache.clear();
    this._parentCache.clear();
    this._diffCache.clear();
    this._contentCache.clear();
    this._hoverByUri.clear();
    this._rendered.clear();
  }

  private _getConfig<T>(key: string, defaultValue: T): T {
    return vscode.workspace.getConfiguration(CONFIG_SECTION).get<T>(`${LINE_BLAME_CONFIG_PREFIX}.${key}`, defaultValue);
  }

  private _schedule(editor: vscode.TextEditor, kind: 'selection' | 'document' = 'selection'): void {
    if (this._disposed) {
      return;
    }
    if (!this._getConfig('enabled', true)) {
      this._clearAll();
      return;
    }
    const delayMs = Math.max(
      0,
      kind === 'document'
        ? this._getConfig('documentDelay', DEFAULT_DOCUMENT_DELAY_MS)
        : this._getConfig('delay', DEFAULT_DELAY_MS),
    );
    const document = editor.document;
    const line = editor.selection.active.line;
    const target = { uri: document.uri.toString(), version: document.version, line };
    if (
      kind === 'selection' &&
      this._lastTarget?.uri === target.uri &&
      this._lastTarget.version === target.version &&
      this._lastTarget.line === target.line
    ) {
      return;
    }
    this._lastTarget = target;
    if (this._timer) {
      clearTimeout(this._timer);
    }
    this._timer = setTimeout(() => {
      this._timer = undefined;
      void this._update(editor);
    }, delayMs);
  }

  private _scheduleRetry(editor: vscode.TextEditor): void {
    if (this._disposed) {
      return;
    }
    if (this._retryTimer) {
      clearTimeout(this._retryTimer);
    }
    this._retryTimer = setTimeout(() => {
      this._retryTimer = undefined;
      if (this._disposed || !vscode.window.visibleTextEditors.includes(editor)) {
        return;
      }
      void this._update(editor);
    }, RETRY_DELAY_MS);
  }

  private async _update(editor: vscode.TextEditor): Promise<void> {
    const requestId = ++this._requestId;
    const document = editor.document;
    const version = document.version;
    if (
      this._disposed ||
      editor.selections.length !== 1 ||
      !editor.selection.isEmpty ||
      document.uri.scheme !== 'file'
    ) {
      this._clearEditor(editor);
      return;
    }
    const maxFileLines = this._getConfig('maxFileLines', DEFAULT_MAX_FILE_LINES);
    if (document.lineCount > maxFileLines) {
      this._clearEditor(editor);
      return;
    }
    const repo = this._manager.getRepoForFile(document.uri.fsPath);
    if (!repo) {
      this._clearEditor(editor);
      return;
    }
    const root = repo.root;
    const relativePath = path.relative(root, document.uri.fsPath).replace(/\\/g, '/');
    if (!relativePath || relativePath.startsWith('..') || path.isAbsolute(relativePath)) {
      this._clearEditor(editor);
      return;
    }
    if (repo.refreshing) {
      this._scheduleRetry(editor);
      return;
    }

    const line = editor.selection.active.line;
    const contentSignature = await this._contentSignature(document);
    let workingCopyCommitId = await this._getWorkingCopyCommitId(repo, false);
    if (this._disposed || requestId !== this._requestId) {
      return;
    }

    const annotationWindow = this._annotationWindow(document, line);
    const cacheSignature = annotationWindow
      ? `${contentSignature}#${annotationWindow.from}-${annotationWindow.to}`
      : contentSignature;
    let cacheKey = lineBlameCacheKey(root, document.uri.fsPath, cacheSignature, workingCopyCommitId);
    const cached = this._cache.has(cacheKey);
    let annotations = this._cache.get(cacheKey);
    if (!cached) {
      try {
        annotations = await repo.client.annotateFile(relativePath, '@', annotationWindow);
        workingCopyCommitId = await this._getWorkingCopyCommitId(repo, true);
      } catch (err: unknown) {
        annotations = undefined;
        getLogger().debug(`[LineBlame] annotate failed for ${relativePath}: ${String(err)}`);
      }
      if (this._disposed || requestId !== this._requestId) {
        return;
      }
      cacheKey = lineBlameCacheKey(root, document.uri.fsPath, cacheSignature, workingCopyCommitId);
      this._cache.set(cacheKey, annotations);
      this._trimCache(this._cache);
    }

    if (this._disposed || requestId !== this._requestId || document.version !== version) {
      return;
    }
    if (editor.selection.active.line !== line) {
      return;
    }
    const annotation = findAnnotation(annotations, line);
    if (!annotation) {
      this._clearEditor(editor);
      return;
    }
    const uncommitted = isUncommittedLine(annotation, workingCopyCommitId);
    const text = formatLineBlameText(annotation, { maxLength: MAX_TEXT_LENGTH, uncommitted });
    if (!text) {
      this._clearEditor(editor);
      return;
    }

    const showHover = this._getConfig('showHover', true);
    const lineHistoryLink = buildLineHistoryLink(root, relativePath, annotation.line);
    const hover = showHover
      ? {
          resolve: () =>
            this._resolveHoverMarkdown(
              repo,
              root,
              relativePath,
              annotation,
              uncommitted,
              workingCopyCommitId,
              contentSignature,
              annotationWindow,
              line,
              document,
              lineHistoryLink,
            ),
        }
      : undefined;
    this._applyDecoration(editor, line, text, hover, { line, annotation, uncommitted }, version);
  }

  private _applyDecoration(
    editor: vscode.TextEditor,
    line: number,
    text: string,
    hover: { resolve: () => Promise<string> } | undefined,
    relativeState: RenderedEntry,
    expectedVersion: number,
  ): void {
    const document = editor.document;
    if (document.version !== expectedVersion || line < 0 || line >= document.lineCount) {
      return;
    }
    const range = new vscode.Range(line, 0, line, document.lineAt(line).text.length);
    this._clearAll();
    editor.setDecorations(this._decoration, [{ range, renderOptions: { after: { contentText: text } } }]);
    const uri = document.uri.toString();
    if (hover === undefined) {
      this._hoverByUri.delete(uri);
    } else {
      this._hoverByUri.set(uri, { line, resolve: hover.resolve });
    }
    this._rendered.set(uri, relativeState);
  }

  private async _provideHover(
    document: vscode.TextDocument,
    position: vscode.Position,
  ): Promise<vscode.Hover | undefined> {
    const uri = document.uri.toString();
    const entry = this._hoverByUri.get(uri);
    if (!entry || entry.line !== position.line) {
      return undefined;
    }
    let text: string;
    try {
      text = await entry.resolve();
    } catch (err: unknown) {
      getLogger().debug(`[LineBlame] hover failed for ${document.uri.fsPath}:${position.line + 1}: ${String(err)}`);
      return undefined;
    }
    if (!text || this._hoverByUri.get(uri) !== entry) {
      return undefined;
    }
    const markdown = new vscode.MarkdownString(text);
    markdown.isTrusted = { enabledCommands: TRUSTED_COMMANDS };
    return new vscode.Hover(markdown, document.lineAt(entry.line).range);
  }

  private async _resolveHoverMarkdown(
    repo: RepoState,
    root: string,
    relativePath: string,
    annotation: LineAnnotation,
    uncommitted: boolean,
    workingCopyCommitId: string | undefined,
    contentSignature: string,
    window: { from: number; to: number } | undefined,
    line: number,
    document: vscode.TextDocument,
    lineHistoryLink: string,
  ): Promise<string> {
    const showDiff = this._getConfig('showLineDiff', true);
    if (uncommitted) {
      const [diff, parentAnnotations] = await Promise.all([
        showDiff
          ? this._getLineChange(repo, annotation.commitId, relativePath, line, document)
          : Promise.resolve(undefined),
        this._getParentAnnotations(repo, root, contentSignature, relativePath, workingCopyCommitId, window),
      ]);
      const parentAnnotation = findAnnotation(parentAnnotations, line);
      const description = parentAnnotation
        ? await this._getCommitDescription(repo, parentAnnotation.commitId)
        : undefined;
      return formatUncommittedHoverMarkdown(parentAnnotation, description, diff, lineHistoryLink);
    }
    const [diff, description] = await Promise.all([
      showDiff
        ? this._getLineChange(repo, annotation.commitId, relativePath, line, document)
        : Promise.resolve(undefined),
      this._getCommitDescription(repo, annotation.commitId),
    ]);
    return formatHoverMarkdown(annotation, { description, diff, lineHistoryLink });
  }

  private async _getParentAnnotations(
    repo: RepoState,
    root: string,
    contentSignature: string,
    relativePath: string,
    workingCopyCommitId: string | undefined,
    window: { from: number; to: number } | undefined,
  ): Promise<LineAnnotation[] | undefined> {
    const windowKey = window ? `#${window.from}-${window.to}` : '';
    const key = `@-|${root}|${relativePath}|${contentSignature}${windowKey}|${workingCopyCommitId ?? ''}`;
    if (this._parentCache.has(key)) {
      return this._parentCache.get(key);
    }
    let annotations: LineAnnotation[] | undefined;
    try {
      annotations = await repo.client.annotateFile(relativePath, '@-', window);
    } catch (err: unknown) {
      getLogger().debug(`[LineBlame] parent annotate failed for ${relativePath}: ${String(err)}`);
    }
    this._parentCache.set(key, annotations);
    this._trimCache(this._parentCache);
    return annotations;
  }

  private async _getCommitDescription(repo: RepoState, commitId: string): Promise<string | undefined> {
    if (this._detailsCache.has(commitId)) {
      return this._detailsCache.get(commitId);
    }
    let description: string | undefined;
    try {
      description = await repo.client.getCommitDescription(commitId);
    } catch (err: unknown) {
      getLogger().debug(`[LineBlame] commit description failed for ${commitId}: ${String(err)}`);
    }
    this._detailsCache.set(commitId, description);
    this._trimCache(this._detailsCache);
    return description;
  }

  private async _getLineChange(
    repo: RepoState,
    revision: string,
    relativePath: string,
    zeroBasedLine: number,
    document: vscode.TextDocument,
  ): Promise<LineChange | undefined> {
    const [chunks, commitLines] = await Promise.all([
      this._getDiffChunks(repo, revision, relativePath),
      this._getCommitContent(repo, revision, relativePath),
    ]);
    if (!chunks || !commitLines) {
      return undefined;
    }
    const bufferToCommit = buildBufferToCommitLineMap(commitLines, document.getText().split('\n'));
    const commitLine = bufferToCommit.get(zeroBasedLine);
    if (commitLine === undefined) {
      getLogger().debug(`[LineBlame] diff miss ${relativePath}:${zeroBasedLine + 1} (rewritten line)`);
      return undefined;
    }
    return pickLineChange(chunks, commitLine + 1);
  }

  private async _getDiffChunks(
    repo: RepoState,
    revision: string,
    relativePath: string,
  ): Promise<readonly DiffChunkLike[] | undefined> {
    const key = `${revision}|${relativePath}`;
    if (this._diffCache.has(key)) {
      return this._diffCache.get(key);
    }
    let chunks: readonly DiffChunkLike[] | undefined;
    try {
      const output = await repo.client.getFileDiff(revision, relativePath);
      chunks = output ? parseUnifiedDiff(output) : undefined;
    } catch (err: unknown) {
      getLogger().debug(`[LineBlame] diff lookup failed for ${relativePath}: ${String(err)}`);
    }
    this._diffCache.set(key, chunks);
    this._trimCache(this._diffCache);
    return chunks;
  }

  private async _getCommitContent(
    repo: RepoState,
    revision: string,
    relativePath: string,
  ): Promise<string[] | undefined> {
    const key = `${revision}|${relativePath}`;
    if (this._contentCache.has(key)) {
      return this._contentCache.get(key);
    }
    let lines: string[] | undefined;
    try {
      const content = await repo.client.getFileContent(revision, relativePath);
      lines = content.split('\n');
    } catch (err: unknown) {
      getLogger().debug(`[LineBlame] content lookup failed for ${relativePath}: ${String(err)}`);
    }
    this._contentCache.set(key, lines);
    this._trimCache(this._contentCache);
    return lines;
  }

  private _trimCache<T>(map: Map<string, T>): void {
    while (map.size > MAX_CACHED_FILES) {
      const oldest = map.keys().next();
      if (oldest.done) {
        return;
      }
      map.delete(oldest.value);
    }
  }

  private async _getWorkingCopyCommitId(repo: RepoState, force: boolean): Promise<string | undefined> {
    const now = Date.now();
    if (!force && this._workingCopy?.root === repo.root && now - this._workingCopy.at < WORKING_COPY_TTL_MS) {
      return this._workingCopy.id;
    }
    const id = await repo.client.getWorkingCopyCommitId();
    this._workingCopy = { root: repo.root, id, at: Date.now() };
    return id;
  }

  private async _contentSignature(document: vscode.TextDocument): Promise<string> {
    try {
      const stat = await vscode.workspace.fs.stat(document.uri);
      return `${stat.mtime}:${stat.size}`;
    } catch (err: unknown) {
      getLogger().debug(`[LineBlame] stat failed for ${document.uri.fsPath}: ${String(err)}`);
      return `v${document.version}`;
    }
  }

  private _annotationWindow(document: vscode.TextDocument, line: number): { from: number; to: number } | undefined {
    if (document.lineCount <= ANNOTATION_WINDOW_LINES * 2 + 1) {
      return undefined;
    }
    return {
      from: Math.max(1, line + 1 - ANNOTATION_WINDOW_LINES),
      to: Math.min(document.lineCount, line + 1 + ANNOTATION_WINDOW_LINES),
    };
  }

  private _invalidate(fsPath: string, relativePath?: string): void {
    const suffix = `|${fsPath}|`;
    for (const key of this._cache.keys()) {
      if (key.includes(suffix)) {
        this._cache.delete(key);
      }
    }
    if (!relativePath) {
      this._diffCache.clear();
      return;
    }
    const diffSuffix = `|${relativePath}`;
    for (const key of this._diffCache.keys()) {
      if (key.endsWith(diffSuffix)) {
        this._diffCache.delete(key);
      }
    }
  }

  private _clearAll(): void {
    for (const editor of vscode.window.visibleTextEditors) {
      this._clearEditor(editor);
    }
  }

  private _clearEditor(editor: vscode.TextEditor): void {
    editor.setDecorations(this._decoration, []);
    const uri = editor.document.uri.toString();
    this._hoverByUri.delete(uri);
    this._rendered.delete(uri);
  }

  private _refreshRelativeLabels(): void {
    if (this._disposed) {
      return;
    }
    for (const editor of vscode.window.visibleTextEditors) {
      const uri = editor.document.uri.toString();
      const state = this._rendered.get(uri);
      if (!state) {
        continue;
      }
      const document = editor.document;
      if (state.line < 0 || state.line >= document.lineCount) {
        continue;
      }
      const text = formatLineBlameText(state.annotation, {
        maxLength: MAX_TEXT_LENGTH,
        uncommitted: state.uncommitted,
      });
      if (!text) {
        continue;
      }
      editor.setDecorations(this._decoration, [
        {
          range: new vscode.Range(state.line, 0, state.line, document.lineAt(state.line).text.length),
          renderOptions: { after: { contentText: text } },
        },
      ]);
    }
  }
}

import type { LineHistoryEntry } from './line-history';

export type JvlViewMode = 'repos' | 'changes' | 'log';

export type RepoSortKey = 'workspace' | 'name' | 'nameDesc' | 'recentCommit' | 'changeCount' | 'conflicts';

export interface JjBookmark {
  name: string;
  remote?: string | null;
}

export interface CommitParent {
  commit_id: string;
  change_id: string;
  is_immutable?: boolean;
}

export type FileStatus = 'modified' | 'added' | 'renamed' | 'copied' | 'deleted';

export interface JjFileChange {
  path: string;
  oldPath?: string;
  status: FileStatus;
  conflicted?: boolean;
  conflictSides?: number;
}

export interface JjLogEntry {
  commit_id: string;
  change_id: string;
  change_id_shortest?: string;
  description: string;
  author: {
    name: string;
    email: string;
    timestamp: string;
  };
  committer: {
    name: string;
    email: string;
    timestamp: string;
  };
  parents: CommitParent[];
  bookmarks: JjBookmark[];
  tags?: string[];
  working_copies?: string[];
  is_current_working_copy?: boolean;
  is_immutable?: boolean;
  is_root?: boolean;
  is_empty?: boolean;
  is_divergent?: boolean;
  conflict?: boolean;
  changes?: JjFileChange[];
}

export interface RepoRow {
  root: string;
  name: string;
  changeCount?: number;
  conflictCount: number;
  unpushedCount?: number;
  lastCommitAt?: string;
  isFocused: boolean;
}

export interface ChangesGroup {
  changeId: string;
  commitId: string;
  label: string;
  description: string;
  isWorkingCopy: boolean;
  isMutable: boolean;
  isEmpty?: boolean;
  canSquash?: boolean;
  changes: JjFileChange[];
}

export interface ChangesSnapshot {
  root: string;
  currentEntry?: JjLogEntry;
  description: string;
  workingCopyChanges: JjFileChange[];
  conflictedPaths: string[];
  workingCopyCount: number;
  conflictCount: number;
  unpushedCount?: number;
  parentMutable: boolean;
  hasChild: boolean;
  ancestors: ChangesGroup[];
  version: string;
}

export interface LogSnapshot {
  root?: string;
  entries: JjLogEntry[];
  version: string;
}

export interface JvlWebviewState {
  mode: JvlViewMode;
  repos: RepoRow[];
  focusedRoot?: string;
  changes?: ChangesSnapshot;
  log?: LogSnapshot;
  draft: string;
  viewMode: 'list' | 'tree';
  openDiffOnClick: boolean;
  reposLoading: boolean;
  loading: boolean;
  sortKey: RepoSortKey;
  seq: number;
}

export interface CommitDetailsState {
  mode: 'commitDetails';
  root: string;
  entry?: JjLogEntry;
  draft: string;
  persisted: string;
  saving: boolean;
  error?: string;
  seq: number;
}

export interface LineHistoryState {
  mode: 'lineHistory';
  root: string;
  path: string;
  line: number;
  entries: LineHistoryEntry[];
  seq: number;
}

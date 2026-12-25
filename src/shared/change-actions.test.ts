import { describe, expect, it } from 'vitest';
import { getGroupActions, getHoverActions, getRowActions, toMenuEntries } from './change-actions';

const baseRow = {
  rowType: 'file' as const,
  groupKind: 'working-copy' as const,
  isMutable: true,
  parentMutable: true,
  canSquashAncestor: false,
  canSquashIntoAncestor: false,
  hasChild: false,
};

describe('getRowActions', () => {
  it('working copy file has open, restore, squash parent, split and untrack', () => {
    expect(getRowActions(baseRow).map((action) => action.id)).toEqual([
      'openFile',
      'restore',
      'squashFilesIntoParent',
      'splitAbove',
      'splitBelow',
      'untrack',
    ]);
  });

  it('working copy adds ancestor/child squash when available', () => {
    expect(
      getRowActions({ ...baseRow, canSquashIntoAncestor: true, hasChild: true }).map((action) => action.id),
    ).toEqual([
      'openFile',
      'restore',
      'squashFilesIntoAncestor',
      'squashFilesIntoParent',
      'squashFilesIntoChild',
      'splitAbove',
      'splitBelow',
      'untrack',
    ]);
  });

  it('conflicts file only has open and restore', () => {
    expect(getRowActions({ ...baseRow, groupKind: 'conflicts' }).map((action) => action.id)).toEqual([
      'openFile',
      'restore',
    ]);
  });

  it('ancestor file has squash actions and split, no untrack', () => {
    const ids = getRowActions({
      ...baseRow,
      groupKind: 'ancestor',
      isMutable: true,
      canSquashAncestor: true,
      canSquashIntoAncestor: true,
    }).map((action) => action.id);
    expect(ids).toEqual([
      'openFile',
      'restore',
      'squashFilesIntoAncestor',
      'squashFilesIntoParent',
      'squashFilesIntoChild',
      'splitAbove',
      'splitBelow',
    ]);
    expect(ids).not.toContain('untrack');
  });

  it('folder only supports untrack in working copy', () => {
    expect(getRowActions({ ...baseRow, rowType: 'folder' }).map((action) => action.id)).toEqual(['untrack']);
    expect(getRowActions({ ...baseRow, rowType: 'folder', groupKind: 'ancestor' })).toEqual([]);
    expect(getRowActions({ ...baseRow, rowType: 'folder', groupKind: 'conflicts' })).toEqual([]);
  });

  it('hover actions exclude split and untrack', () => {
    const hover = getHoverActions(getRowActions(baseRow)).map((action) => action.id);
    expect(hover).toEqual(['openFile', 'restore', 'squashFilesIntoParent']);
  });

  it('swaps the first hover action when openDiffOnClick is false', () => {
    const disabled = getRowActions({ ...baseRow, openDiffOnClick: false });
    expect(disabled[0].id).toBe('openDiff');
    expect(disabled[0].label).toBe('Open Diff');
    expect(disabled[0].icon).toBe('codicon-diff-single');
    expect(getHoverActions(disabled).map((action) => action.id)).toEqual([
      'openDiff',
      'restore',
      'squashFilesIntoParent',
    ]);
    expect(toMenuEntries(disabled)[0].action).toBe('openDiff');
  });

  it('uses original project icons and Open File label', () => {
    const [open] = getRowActions(baseRow);
    expect(open.label).toBe('Open File');
    expect(open.icon).toBe('codicon-go-to-file');
    const ancestorActions = getRowActions({
      ...baseRow,
      groupKind: 'ancestor',
      isMutable: true,
      canSquashAncestor: true,
      canSquashIntoAncestor: true,
    });
    expect(ancestorActions.find((action) => action.id === 'squashFilesIntoAncestor')?.icon).toBe('jj-icon-squash-into');
    const groupActions = getGroupActions({
      groupKind: 'ancestor',
      canAbsorb: false,
      canSquash: true,
      isMutable: true,
    });
    expect(groupActions.find((action) => action.id === 'squashRevisionIntoAncestor')?.icon).toBe('jj-icon-squash-into');
  });
});

describe('getGroupActions', () => {
  it('working copy group shows absorb, abandon and two squashes', () => {
    expect(
      getGroupActions({ groupKind: 'working-copy', canAbsorb: true, canSquash: true, isMutable: true }).map(
        (action) => action.id,
      ),
    ).toEqual(['absorb', 'abandon', 'squashRevisionIntoAncestor', 'squashRevisionIntoParent']);
  });

  it('working copy group hover includes the two squashes', () => {
    const hover = getHoverActions(
      getGroupActions({ groupKind: 'working-copy', canAbsorb: false, canSquash: true, isMutable: true }),
    ).map((action) => action.id);
    expect(hover).toEqual(['abandon', 'squashRevisionIntoAncestor', 'squashRevisionIntoParent']);
  });

  it('working copy group hides absorb without mutable parent', () => {
    expect(
      getGroupActions({ groupKind: 'working-copy', canAbsorb: false, canSquash: false, isMutable: true }).map(
        (action) => action.id,
      ),
    ).toEqual(['abandon']);
  });

  it('ancestor group shows squash, details and edit', () => {
    expect(
      getGroupActions({ groupKind: 'ancestor', canAbsorb: false, canSquash: true, isMutable: true }).map(
        (action) => action.id,
      ),
    ).toEqual(['squashRevisionIntoAncestor', 'squashRevisionIntoParent', 'showDetails', 'edit']);
  });

  it('conflicts group has no actions', () => {
    expect(getGroupActions({ groupKind: 'conflicts', canAbsorb: true, canSquash: true, isMutable: true })).toEqual([]);
  });
});

describe('toMenuEntries', () => {
  it('adds separators when action group changes', () => {
    const entries = toMenuEntries(getRowActions(baseRow));
    expect(entries.map((entry) => [entry.action, entry.separatorBefore])).toEqual([
      ['openFile', false],
      ['restore', false],
      ['squashFilesIntoParent', false],
      ['splitAbove', true],
      ['splitBelow', false],
      ['untrack', true],
    ]);
  });
});

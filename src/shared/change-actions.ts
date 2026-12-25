export type ChangesActionId =
  | 'openFile'
  | 'openDiff'
  | 'restore'
  | 'squashFilesIntoAncestor'
  | 'squashFilesIntoParent'
  | 'squashFilesIntoChild'
  | 'splitAbove'
  | 'splitBelow'
  | 'untrack'
  | 'absorb'
  | 'abandon'
  | 'squashRevisionIntoAncestor'
  | 'squashRevisionIntoParent'
  | 'showDetails'
  | 'edit';

export interface ChangeActionDef {
  readonly id: ChangesActionId;
  readonly label: string;
  readonly icon?: string;
  readonly group: string;
  readonly hover: boolean;
  readonly danger?: boolean;
}

export const CHANGE_ACTIONS: Record<ChangesActionId, ChangeActionDef> = {
  openFile: {
    id: 'openFile',
    label: 'Open File',
    icon: 'codicon-go-to-file',
    group: 'inline',
    hover: true,
  },
  openDiff: {
    id: 'openDiff',
    label: 'Open Diff',
    icon: 'codicon-diff-single',
    group: 'inline',
    hover: true,
  },
  restore: {
    id: 'restore',
    label: 'Restore',
    icon: 'codicon-discard',
    group: 'inline',
    hover: true,
  },
  squashFilesIntoAncestor: {
    id: 'squashFilesIntoAncestor',
    label: 'Squash File(s) into Ancestor...',
    icon: 'jj-icon-squash-into',
    group: 'inline',
    hover: true,
  },
  squashFilesIntoParent: {
    id: 'squashFilesIntoParent',
    label: 'Squash File(s) into Parent',
    icon: 'codicon-arrow-down',
    group: 'inline',
    hover: true,
  },
  squashFilesIntoChild: {
    id: 'squashFilesIntoChild',
    label: 'Squash File(s) into Child',
    icon: 'codicon-arrow-up',
    group: 'inline',
    hover: true,
  },
  splitAbove: {
    id: 'splitAbove',
    label: 'Split File into New Commit Above',
    group: 'split',
    hover: false,
  },
  splitBelow: {
    id: 'splitBelow',
    label: 'Split File into New Commit Below',
    group: 'split',
    hover: false,
  },
  untrack: {
    id: 'untrack',
    label: 'Untrack',
    group: 'modify',
    hover: false,
    danger: true,
  },
  absorb: {
    id: 'absorb',
    label: 'Absorb',
    icon: 'codicon-magnet',
    group: 'group-inline',
    hover: true,
  },
  abandon: {
    id: 'abandon',
    label: 'Abandon',
    icon: 'codicon-trash',
    group: 'group-inline',
    hover: true,
    danger: true,
  },
  squashRevisionIntoAncestor: {
    id: 'squashRevisionIntoAncestor',
    label: 'Squash Revision into Ancestor...',
    icon: 'jj-icon-squash-into',
    group: 'group-inline',
    hover: true,
  },
  squashRevisionIntoParent: {
    id: 'squashRevisionIntoParent',
    label: 'Squash Revision into Parent',
    icon: 'codicon-arrow-down',
    group: 'group-inline',
    hover: true,
  },
  showDetails: {
    id: 'showDetails',
    label: 'Show Details',
    icon: 'codicon-list-selection',
    group: 'group-inline',
    hover: true,
  },
  edit: {
    id: 'edit',
    label: 'Edit',
    icon: 'codicon-edit',
    group: 'group-inline',
    hover: true,
  },
};

export type ChangeGroupKind = 'conflicts' | 'working-copy' | 'ancestor';

export interface RowActionContext {
  rowType: 'file' | 'folder';
  groupKind: ChangeGroupKind;
  isMutable: boolean;
  parentMutable: boolean;
  canSquashAncestor: boolean;
  canSquashIntoAncestor: boolean;
  hasChild: boolean;
  openDiffOnClick?: boolean;
}

export function getRowActions(ctx: RowActionContext): ChangeActionDef[] {
  if (ctx.rowType === 'folder') {
    return ctx.groupKind === 'working-copy' ? [CHANGE_ACTIONS.untrack] : [];
  }
  const openAction = ctx.openDiffOnClick === false ? CHANGE_ACTIONS.openDiff : CHANGE_ACTIONS.openFile;
  if (ctx.groupKind === 'conflicts') {
    return [openAction, CHANGE_ACTIONS.restore];
  }
  const actions: ChangeActionDef[] = [openAction, CHANGE_ACTIONS.restore];
  if (ctx.groupKind === 'working-copy') {
    if (ctx.canSquashIntoAncestor) {
      actions.push(CHANGE_ACTIONS.squashFilesIntoAncestor);
    }
    if (ctx.parentMutable) {
      actions.push(CHANGE_ACTIONS.squashFilesIntoParent);
    }
    if (ctx.hasChild) {
      actions.push(CHANGE_ACTIONS.squashFilesIntoChild);
    }
    actions.push(CHANGE_ACTIONS.splitAbove, CHANGE_ACTIONS.splitBelow, CHANGE_ACTIONS.untrack);
    return actions;
  }
  if (ctx.canSquashIntoAncestor) {
    actions.push(CHANGE_ACTIONS.squashFilesIntoAncestor);
  }
  if (ctx.canSquashAncestor) {
    actions.push(CHANGE_ACTIONS.squashFilesIntoParent);
  }
  actions.push(CHANGE_ACTIONS.squashFilesIntoChild);
  if (ctx.isMutable) {
    actions.push(CHANGE_ACTIONS.splitAbove, CHANGE_ACTIONS.splitBelow);
  }
  return actions;
}

export interface GroupActionContext {
  groupKind: ChangeGroupKind;
  canAbsorb: boolean;
  canSquash: boolean;
  isMutable: boolean;
}

export function getGroupActions(ctx: GroupActionContext): ChangeActionDef[] {
  if (ctx.groupKind === 'working-copy') {
    const actions: ChangeActionDef[] = [];
    if (ctx.canAbsorb) {
      actions.push(CHANGE_ACTIONS.absorb);
    }
    actions.push(CHANGE_ACTIONS.abandon);
    if (ctx.canSquash) {
      actions.push(CHANGE_ACTIONS.squashRevisionIntoAncestor, CHANGE_ACTIONS.squashRevisionIntoParent);
    }
    return actions;
  }
  if (ctx.groupKind === 'ancestor') {
    const actions: ChangeActionDef[] = [];
    if (ctx.canSquash) {
      actions.push(CHANGE_ACTIONS.squashRevisionIntoAncestor, CHANGE_ACTIONS.squashRevisionIntoParent);
    }
    actions.push(CHANGE_ACTIONS.showDetails);
    if (ctx.isMutable) {
      actions.push(CHANGE_ACTIONS.edit);
    }
    return actions;
  }
  return [];
}

export function getHoverActions(actions: readonly ChangeActionDef[]): ChangeActionDef[] {
  return actions.filter((action) => action.hover);
}

export interface MenuEntry {
  action: ChangesActionId;
  label: string;
  icon?: string;
  danger?: boolean;
  separatorBefore: boolean;
}

export function toMenuEntries(actions: readonly ChangeActionDef[]): MenuEntry[] {
  const entries: MenuEntry[] = [];
  let previousGroup = '';
  for (const action of actions) {
    entries.push({
      action: action.id,
      label: action.label,
      icon: action.icon,
      danger: action.danger,
      separatorBefore: previousGroup !== '' && previousGroup !== action.group,
    });
    previousGroup = action.group;
  }
  return entries;
}

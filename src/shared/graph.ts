import type { JjLogEntry } from './types';

export interface GraphRowLayout {
  entry: JjLogEntry;
  /** Lane of this commit's node. */
  lane: number;
  /** Occupied lanes before this row (undefined = empty lane). */
  before: (string | undefined)[];
  /** Occupied lanes after processing this row. */
  after: (string | undefined)[];
  /** Lane of each parent in `after`. */
  parentLanes: number[];
  /** Total lane columns used by this row. */
  columns: number;
}

function trimTrailingEmpty(lanes: (string | undefined)[]): (string | undefined)[] {
  let end = lanes.length;
  while (end > 0 && lanes[end - 1] === undefined) {
    end -= 1;
  }
  return lanes.slice(0, end);
}

function maxColumns(before: readonly (string | undefined)[], after: readonly (string | undefined)[]): number {
  return Math.max(before.length, after.length, 1);
}

/**
 * Assigns lanes to commits. Input is expected in jj log order (children before parents).
 */
export function computeGraphRows(entries: readonly JjLogEntry[]): GraphRowLayout[] {
  let lanes: (string | undefined)[] = [];
  const rows: GraphRowLayout[] = [];

  for (const entry of entries) {
    const before = [...lanes];
    let lane = lanes.indexOf(entry.change_id);
    if (lane === -1) {
      lane = lanes.length;
      lanes.push(entry.change_id);
    }

    const parents = [...new Set(entry.parents.map((parent) => parent.change_id))];
    const after = [...lanes];
    after[lane] = undefined;

    for (const parent of parents) {
      const existing = after.indexOf(parent);
      if (existing !== -1) {
        continue;
      }
      if (after[lane] === undefined) {
        after[lane] = parent;
      } else {
        after.push(parent);
      }
    }

    const trimmed = trimTrailingEmpty(after);
    const parentLanes = parents.map((parent) => trimmed.indexOf(parent)).filter((index) => index !== -1);

    rows.push({
      entry,
      lane,
      before,
      after: trimmed,
      parentLanes,
      columns: maxColumns(before, trimmed),
    });
    lanes = trimmed;
  }

  return rows;
}

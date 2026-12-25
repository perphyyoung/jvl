import { diffArrays } from 'diff';
import { stripCarriageReturn } from './line-blame';

/**
 * Maps line numbers of the buffer to the same lines in a committed version of the file.
 * Only lines whose content is unchanged get an entry: a rewritten line has no counterpart.
 */
export function buildBufferToCommitLineMap(
  commitLines: readonly string[],
  bufferLines: readonly string[],
): Map<number, number> {
  const map = new Map<number, number>();
  const changes = diffArrays(
    commitLines.map((line) => stripCarriageReturn(line)),
    bufferLines.map((line) => stripCarriageReturn(line)),
  );

  let commitLine = 0;
  let bufferLine = 0;
  for (const change of changes) {
    const count = change.count ?? 0;
    if (!change.added && !change.removed) {
      for (let offset = 0; offset < count; offset++) {
        map.set(bufferLine + offset, commitLine + offset);
      }
      commitLine += count;
      bufferLine += count;
      continue;
    }
    if (change.removed) {
      commitLine += count;
    } else {
      bufferLine += count;
    }
  }
  return map;
}

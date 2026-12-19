export function composeOpHeadsVersion(names: readonly string[]): string {
  return [...names]
    .filter((name) => name.length > 0)
    .sort()
    .join(',');
}

export function isStaleSnapshot(captured: string | undefined, current: string | undefined): boolean {
  return Boolean(captured) && Boolean(current) && captured !== current;
}

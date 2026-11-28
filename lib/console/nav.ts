/**
 * How the sidebar groups behave.
 *
 * The console had about twenty-five items in a fixed 240px panel, so the
 * last group was always sliced by the bottom of the screen and the reader
 * could not tell a clipped row from a broken one. The fix is not a
 * taller panel — it is fewer visible rows: the groups an operator uses
 * every day are open, and the ones they visit occasionally are closed.
 */
export const COLLAPSED_GROUPS = ["Network"] as const;

export function collapsedByDefault(group: string): boolean {
  return (COLLAPSED_GROUPS as readonly string[]).includes(group);
}

export function navGroups<T extends { group: string }>(groups: T[]): T[] {
  return groups;
}

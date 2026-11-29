/** Joins the labels on a submenu's path (File ▸ Export ▸ …). */
export const SUBMENU_SEP = '␟';

/** True when `path`'s submenu is on the open trail: itself or an ancestor of
 *  the deepest one open. */
export function isOnOpenTrail(open: string | null, path: string): boolean {
  return open === path || (open != null && open.startsWith(path + SUBMENU_SEP));
}

/**
 * Which submenu is open after a click on the row that owns `path`.
 *
 * A click toggles it: closed opens, open falls back to the parent level, so a
 * click on an inner submenu does not dismiss the whole trail. The exception is
 * a submenu the mouse opened on its way to the click (`openedByHover`): the
 * pointer arriving on the row already opened it, and toggling would shut it
 * again, so the writer's first click on "Collaboration" looked like it did
 * nothing and only the second opened it. That click keeps it open.
 */
export function submenuAfterClick(
  open: string | null,
  path: string,
  parentPath: string,
  openedByHover: boolean,
): string | null {
  if (openedByHover) return isOnOpenTrail(open, path) ? open : path;
  return isOnOpenTrail(open, path) ? (parentPath || null) : path;
}

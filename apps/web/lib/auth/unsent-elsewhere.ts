import { countUnsentChanges } from '../local-db';
import { parseWorkspaces, rememberedWorkspacesText } from '../sync/identity-hint';

/**
 * The names of the workspaces, other than the open one, that hold something sign-out would lose (#716). A queue is sent
 * only while its workspace is open, so the dialog says where to go first.
 */
export async function unsentElsewhere(open: string | null, count = countUnsentChanges): Promise<string[]> {
  const remembered = parseWorkspaces(rememberedWorkspacesText());
  if (!remembered) return [];
  const others = remembered.workspaces.filter(({ id }) => id !== open);
  const counts = await Promise.all(
    others.map(({ id }) => count((database) => database.userId === remembered.userId && database.workspaceId === id)),
  );
  return others.filter((_, index) => (counts[index] ?? 0) > 0).map(({ name }) => name);
}

/** The dialog's sentence about them, or nothing. */
export function unsentElsewhereText(names: readonly string[]): string {
  if (names.length === 0) return '';
  const where = new Intl.ListFormat('en').format(names);
  const open = names.length === 1 ? 'that workspace' : 'those workspaces';
  return `Some of it is in ${where}: to keep it, open ${open} while online before signing out.`;
}

import type { Metadata } from 'next';
import { ShellNotFound } from '../../../components/shell-not-found';

export const metadata: Metadata = { title: 'Not found' };

/**
 * Not found inside the shell (prototypes.md, States, open point 1): an unknown address under a workspace
 * (through `[...rest]`) and every `notFound()` of a page in it. It is also what someone without access sees.
 */
export default function WorkspaceNotFound() {
  return <ShellNotFound />;
}

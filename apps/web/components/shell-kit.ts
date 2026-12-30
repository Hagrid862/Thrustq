'use client';

// What nearly every page of a workspace draws around its content. The workspace layout imports this file, so these are
// in the layout's chunks once. Without it the build copies them into the chunks of each page that draws them, which was
// about 69 kB of all client JavaScript (#774). Nothing else imports this file: take the parts from their own files.
export { EmptyState } from './empty-state';
export { ShellContent } from './shell-content';
export { ShellHeader } from './shell-header';
export { SkeletonList } from './skeleton-list';

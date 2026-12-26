/** A team's mark in a sidebar row: the first letter of its name on a chip. Decorative: the name follows it. */
export function TeamInitial({ name }: { name: string }) {
  return (
    // Drawn by CSS, so the row's text stays the team's name.
    <span
      aria-hidden
      data-initial={[...name][0]?.toUpperCase()}
      className="grid size-16 shrink-0 place-items-center rounded-4 bg-surface-chip text-micro font-semibold text-text-secondary before:content-[attr(data-initial)] group-hover/sidebar-item:bg-surface-raised"
    />
  );
}

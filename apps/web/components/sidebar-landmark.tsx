import type { ReactNode } from 'react';

/**
 * The sidebar as a landmark: the whole of it is the navigation, from the workspace menu to the account. Lurt draws its
 * `Sidebar` as an `aside`, which can't take the role of a navigation (ARIA in HTML), so that one has no role
 * (`role="none"`, and no name) and this is the `nav` in it, laid out as the panel lays out its own children.
 */
export function SidebarLandmark({ children }: { children: ReactNode }) {
  return (
    <nav aria-label="Sidebar" className="flex min-h-0 flex-1 flex-col gap-(--sidebar-group-gap)">
      {children}
    </nav>
  );
}

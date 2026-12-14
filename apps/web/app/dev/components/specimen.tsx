import type { ReactNode } from 'react';

/** One component's card on the development components page. */
export function Specimen({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section
      aria-label={title}
      className="rounded-12 border border-border-default bg-surface-panel p-16 shadow-card-light"
    >
      <h2 className="mb-12 text-section text-text-primary">{title}</h2>
      <div className="flex flex-col gap-16">{children}</div>
    </section>
  );
}

/** A labelled row of examples inside a specimen. */
export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-12">
      <span className="w-col-date shrink-0 text-small text-text-tertiary">{label}</span>
      {children}
    </div>
  );
}

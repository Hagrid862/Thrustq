import { Card, CardTitle } from '@lurtia/lurt';
import type { ReactNode } from 'react';

/** One card of the development pages: a Lurt `Card` as the app's own cards are (panel fill, soft shadow, no border). */
export function Specimen({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card render={<section aria-label={title} data-specimen />} className="gap-4 bg-surface-panel p-4 shadow-soft-4">
      {/* biome-ignore lint/a11y/useHeadingContent: `CardTitle` gives the `h2` the title as its children. */}
      <CardTitle render={<h2 />} className="m-0">
        {title}
      </CardTitle>
      <div className="flex min-w-0 flex-col gap-4 text-body text-text-secondary">{children}</div>
    </Card>
  );
}

/** A labelled row of examples inside a specimen. On a phone the label stands on its own line. */
export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-3">
      <span className="w-24 shrink-0 text-small text-text-tertiary max-md:w-full">{label}</span>
      {children}
    </div>
  );
}

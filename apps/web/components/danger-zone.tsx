import { type ReactNode, useId } from 'react';

/** The last part of a settings page: what takes something away, under its own heading, apart from the rest. */
export function DangerZone({ children }: { children: ReactNode }) {
  const heading = useId();
  return (
    <section aria-labelledby={heading} className="mt-8 flex flex-col gap-8">
      <h2 id={heading} className="m-0 px-16 text-small-medium text-text-tertiary">
        Danger zone
      </h2>
      {children}
    </section>
  );
}

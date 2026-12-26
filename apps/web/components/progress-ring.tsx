/** A small ring filled to `done` out of `total`, beside the numbers it draws. Decorative: the numbers are read. */
export function ProgressRing({ done, total }: { done: number; total: number }) {
  return (
    <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden className="shrink-0 -rotate-90">
      <circle cx="8" cy="8" r="6" fill="none" strokeWidth="3" className="stroke-border-default" />
      <circle
        cx="8"
        cy="8"
        r="6"
        fill="none"
        strokeWidth="3"
        pathLength="100"
        strokeDasharray={`${total === 0 ? 0 : (done / total) * 100} 100`}
        className="stroke-text-tertiary forced-colors:stroke-[CanvasText]"
      />
    </svg>
  );
}

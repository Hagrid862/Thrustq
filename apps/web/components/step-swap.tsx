'use client';

import { Presence } from '@lurtia/lurt';
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';

type Props = {
  /** Names the step on screen. A new name fades the old content out and the new one in. */
  step: string;
  children: ReactNode;
};

/** Longer than the easing of the height (`--lurt-duration-base`). */
const SWAP_MS = 400;

/**
 * The content of a card that goes through steps (email, code, done): the old step fades out, the new one fades in and
 * the card eases to its height. In between, the card follows its content at once: a message under a field or a button
 * folds open by itself, and a second easing on top would lag behind and cut it. The old step stays, `inert`, until it
 * has faded. What is there on the first render is simply there.
 */
export function StepSwap({ step, children }: Props) {
  const [shown, setShown] = useState({ step, count: 0 });
  if (shown.step !== step) setShown({ step, count: shown.count + 1 });
  const box = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);

  // Only while one step gives way to the next does the height ease.
  useLayoutEffect(() => {
    const outer = box.current;
    if (!outer || shown.count === 0) return;
    outer.dataset.swapping = '';
    const timer = setTimeout(() => delete outer.dataset.swapping, SWAP_MS);
    return () => clearTimeout(timer);
  }, [shown.count]);

  useEffect(() => {
    const inner = content.current;
    const outer = box.current;
    if (!inner || !outer || typeof ResizeObserver === 'undefined') return;
    // Set from a script, so the policy lets it through. The first one is the height it already has: nothing moves.
    const observer = new ResizeObserver(() => {
      outer.style.height = `${inner.offsetHeight}px`;
    });
    observer.observe(inner);
    return () => observer.disconnect();
  }, []);

  return (
    // Clipped 8 px outside its box, so focus rings stay whole while the height moves.
    <div
      ref={box}
      className="data-swapping:transition-[height] data-swapping:duration-(--lurt-duration-base) data-swapping:ease-(--lurt-ease-standard) [clip-path:inset(-8px)]"
    >
      <div ref={content} className="relative flow-root">
        {[shown.count - 1, shown.count].map(
          (count) =>
            count >= 0 && (
              <Presence key={count} present={count === shown.count} appear={count > 0}>
                <div className="motion-fade delay-(--lurt-duration-fast) data-ending-style:absolute data-ending-style:inset-x-0 data-ending-style:top-0 data-ending-style:delay-0">
                  {children}
                </div>
              </Presence>
            ),
        )}
      </div>
    </div>
  );
}

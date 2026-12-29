'use client';

import { Presence } from '@lurtia/lurt';
import { type ReactNode, useEffect, useRef, useState } from 'react';

type Props = {
  /** Names the step on screen. A new name fades the old content out and the new one in. */
  step: string;
  children: ReactNode;
};

/**
 * The content of a card that goes through steps (email, code, done): the old step fades out, the new one fades in and
 * the card eases to its height. A step that only grows (a message under the button) eases too. The old step stays,
 * `inert`, until it has faded. What is there on the first render is simply there.
 */
export function StepSwap({ step, children }: Props) {
  const [shown, setShown] = useState({ step, count: 0 });
  if (shown.step !== step) setShown({ step, count: shown.count + 1 });
  const box = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);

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
      className="transition-[height] duration-(--lurt-duration-base) ease-(--lurt-ease-standard) [clip-path:inset(-8px)]"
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

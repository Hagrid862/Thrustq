'use client';

import { type ReactNode, useEffect, useRef } from 'react';

type Props = {
  children: ReactNode;
  /** Text under the title, `type/reading` `text/secondary`. */
  body?: ReactNode;
  /** Move focus to the title when it appears, so a screen reader reads the new step. Not on page load. */
  focusOnMount?: boolean;
  /** The id of the text under the title, for a field that is described by it. */
  bodyId?: string;
};

/** The title and text at the top of each auth step: `type/issue-title` (components.md, onboarding). */
export function AuthHeading({ children, body, focusOnMount = false, bodyId }: Props) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focusOnMount) heading.current?.focus();
  }, [focusOnMount]);

  return (
    <div className="flex flex-col gap-8">
      <h1
        ref={heading}
        tabIndex={-1}
        // A long title breaks into even lines, not one with a single word under it.
        className="text-balance text-issue-title text-text-primary focus-visible:outline-none"
      >
        {children}
      </h1>
      {body && (
        <p id={bodyId} className="text-reading text-text-secondary">
          {body}
        </p>
      )}
    </div>
  );
}

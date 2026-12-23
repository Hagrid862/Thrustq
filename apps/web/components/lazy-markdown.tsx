'use client';

import { type ComponentProps, useEffect, useState } from 'react';
import { safeReportError } from '../lib/report-error';
import type { MentionMarkdown } from './mention-markdown';

type Renderer = typeof MentionMarkdown;

let loaded: Renderer | undefined;
let loading: Promise<void> | undefined;

/** Fetches the renderer. Safe to call again, and a load that failed is tried anew. */
function loadMarkdown(): Promise<void> {
  loading ??= import('./mention-markdown').then(
    (module) => {
      loaded = module.MentionMarkdown;
    },
    (error: unknown) => {
      loading = undefined;
      throw error;
    },
  );
  return loading;
}

/**
 * `MentionMarkdown`, loaded on demand, for a page other than the issue view: the renderer is not in its first load
 * (#609). Until it is there, and when it can't be fetched, the text shows as typed, so nothing is hidden. The
 * connection coming back tries again.
 */
export function LazyMarkdown(props: ComponentProps<Renderer>) {
  const [Loaded, setLoaded] = useState(() => loaded);

  useEffect(() => {
    if (Loaded) return;
    let stopped = false;
    const attempt = () => {
      loadMarkdown().then(
        () => {
          if (!stopped) setLoaded(() => loaded);
        },
        (error: unknown) => {
          // Offline is expected. Anything else is worth knowing.
          if (!stopped && navigator.onLine) safeReportError(error);
        },
      );
    };
    window.addEventListener('online', attempt);
    attempt();
    return () => {
      stopped = true;
      window.removeEventListener('online', attempt);
    };
  }, [Loaded]);

  if (Loaded) return <Loaded {...props} />;
  return <p className="whitespace-pre-wrap break-words text-body text-text-primary">{props.children}</p>;
}

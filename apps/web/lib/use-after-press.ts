import { useCallback, useEffect, useRef } from 'react';

/**
 * Runs a change that moves the page once the press under way has done its work: what is pressed must still be there
 * when the button comes up (#689). With no press under way it runs at once.
 */
export function useAfterPress(): (change: () => void) => void {
  const pressed = useRef(false);
  const waiting = useRef<(() => void) | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const down = (event: MouseEvent) => {
      if (event.button === 0) pressed.current = true;
    };
    const up = () => {
      pressed.current = false;
      const change = waiting.current;
      waiting.current = null;
      // The click follows the release in the same task.
      if (change) timer = setTimeout(change);
    };
    // Mouse events, not pointer events: a tap makes these at its end, which is when focus moves. A drag and a context
    // menu take the release away.
    const ends = ['mouseup', 'dragend', 'contextmenu'] as const;
    document.addEventListener('mousedown', down, true);
    for (const name of ends) document.addEventListener(name, up, true);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('mousedown', down, true);
      for (const name of ends) document.removeEventListener(name, up, true);
    };
  }, []);

  return useCallback((change) => {
    if (pressed.current) waiting.current = change;
    else change();
  }, []);
}

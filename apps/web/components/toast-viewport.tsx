'use client';

import {
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { cx } from '../lib/cx';
import {
  dismissToast,
  getServerToasts,
  getToasts,
  subscribeToToasts,
  TOAST_SHOWN_ACTION_MS,
  TOAST_SHOWN_MS,
  type ToastEntry,
} from '../lib/toast';
import { Toast } from './toast';

/** Only a rollback that needs action interrupts the screen reader (accessibility.md, Feedback). */
const isUrgent = (entry: ToastEntry) => entry.kind === 'rollback' && entry.action !== undefined;

/** Moves focus out of a toast that is going away, back to where it came from. */
function releaseFocus(toast: HTMLElement | null, returnTo: RefObject<Element | null>) {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !toast?.contains(active)) return;
  const target = returnTo.current;
  if (target instanceof HTMLElement && target.isConnected) target.focus();
  else active.blur();
}

function ToastItem({
  entry,
  paused,
  returnTo,
}: {
  entry: ToastEntry;
  paused: boolean;
  returnTo: RefObject<Element | null>;
}) {
  const { id, text, kind, action, leaving } = entry;
  const ref = useRef<HTMLLIElement>(null);
  const remaining = useRef(action ? TOAST_SHOWN_ACTION_MS : TOAST_SHOWN_MS);

  useEffect(() => {
    if (paused || leaving) return;
    const startedAt = Date.now();
    const timer = setTimeout(() => dismissToast(id), remaining.current);
    return () => {
      clearTimeout(timer);
      remaining.current -= Date.now() - startedAt;
    };
  }, [id, paused, leaving]);

  // Focus must not go down with a toast: dismissed from code, or pushed out by a newer one (unmount).
  useLayoutEffect(() => {
    const node = ref.current;
    if (leaving) releaseFocus(node, returnTo);
    return () => releaseFocus(node, returnTo);
  }, [leaving, returnTo]);

  function dismiss() {
    releaseFocus(ref.current, returnTo);
    dismissToast(id);
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key !== 'Escape') return;
    // Only this toast closes, not whatever else listens for Esc.
    event.preventDefault();
    event.stopPropagation();
    dismiss();
  }

  return (
    <li
      ref={ref}
      inert={leaving}
      onKeyDown={onKeyDown}
      // In: 200 ms, out: 150 ms. Transitions, not keyframes, so the fade survives reduced motion.
      className={cx(
        'pointer-events-auto transition-[opacity,translate] ease-(--motion-toast-easing) starting:translate-y-8 starting:opacity-0',
        leaving ? 'translate-y-8 opacity-0 duration-(--motion-toast-out)' : 'duration-(--motion-toast-in)',
      )}
    >
      <Toast
        text={text}
        kind={kind}
        onDismiss={dismiss}
        action={
          action && {
            label: action.label,
            onClick: () => {
              // Dismiss first, so an action that moves focus (a dialog, a new view) has the last word.
              dismiss();
              action.onClick();
            },
          }
        }
      />
    </li>
  );
}

/**
 * Where toasts appear: bottom-right, 16 px inside the content card (so 24 from the window), newest on
 * top, at most three. Render it **once**, at the root of the app, and keep it mounted: its live regions
 * must exist before a toast arrives, or screen readers stay silent.
 *
 * The time of every toast stops while the pointer or focus is on the stack. `Tab` reaches the action and
 * the ×; `Esc` on either dismisses that toast.
 */
export function ToastViewport({ className }: { className?: string }) {
  const toasts = useSyncExternalStore(subscribeToToasts, getToasts, getServerToasts);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [mounted, setMounted] = useState(false);
  const returnTo = useRef<Element | null>(null);
  const stack = useRef<HTMLElement>(null);

  // React reports no blur for focus lost while it removes a toast, so look again after every change.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `toasts` is the change to look after.
  useLayoutEffect(() => {
    if (!stack.current?.contains(document.activeElement)) setFocused(false);
  }, [toasts]);

  // The regions render empty first, so a toast raised before this mounted is announced too.
  useEffect(() => setMounted(true), []);

  // A removed element sends no leave or blur event, so an emptied stack forgets both.
  if (toasts.length === 0 && (hovered || focused)) {
    setHovered(false);
    setFocused(false);
  }

  // Oldest first: a new toast is added at the end of its region, which is what gets read out.
  const announced = mounted ? toasts.toReversed() : [];

  return (
    <>
      {/* `aria-live` as well as the role: a modal dialog hides the rest of the page from screen readers, all but
          the elements that carry the attribute. */}
      <div role="status" aria-live="polite" aria-atomic="false" className="sr-only">
        {announced.map((entry) => !isUrgent(entry) && <p key={entry.id}>{entry.text}</p>)}
      </div>
      <div role="alert" aria-live="assertive" aria-atomic="false" className="sr-only">
        {announced.map((entry) => isUrgent(entry) && <p key={entry.id}>{entry.text}</p>)}
      </div>
      {toasts.length > 0 && (
        <section
          ref={stack}
          aria-label="Notifications"
          onPointerEnter={() => setHovered(true)}
          onPointerLeave={() => setHovered(false)}
          onFocus={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) returnTo.current = event.relatedTarget;
            setFocused(true);
          }}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
          }}
          className={cx(
            'fixed right-24 bottom-24 z-50 w-360 max-w-[calc(100vw-var(--space-48))]',
            // Below `xl` a toast would cover the end of the bulk bar.
            'max-xl:[body:has([data-bulk-bar])_&]:bottom-72',
            className,
          )}
        >
          <ol className="flex flex-col gap-8">
            {toasts.map((entry) => (
              <ToastItem key={entry.id} entry={entry} paused={hovered || focused} returnTo={returnTo} />
            ))}
          </ol>
        </section>
      )}
    </>
  );
}

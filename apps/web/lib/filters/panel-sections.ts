'use client';

import { useSyncExternalStore } from 'react';
import { FILTER_FIELDS, type FilterField } from './model';

/**
 * Which sections of the filters panel are collapsed, per browser (F11 step 3, #199). On first open Status and Label are
 * expanded; the rest start collapsed. Per account (and across devices) is post-MVP (#41).
 */
export const DEFAULT_COLLAPSED: readonly FilterField[] = [
  'priority',
  'assignee',
  'creator',
  'project',
  'cycle',
  'due_date',
  'created',
  'updated',
  'team',
  'milestone',
  'parent',
  'relation',
  'team_status',
  'estimate',
  'subscriber',
  'content',
  'completed',
  'sla',
];

/**
 * The sections of #706 and #775. A choice stored before them says nothing about them, so they stay collapsed until the
 * person opens one, which the stored text then lists under `open`.
 */
const ADDED_LATER: readonly FilterField[] = [
  'team',
  'milestone',
  'parent',
  'relation',
  'team_status',
  'estimate',
  'subscriber',
  'content',
  'completed',
  'sla',
];

/** The sections there were before #433, whose choice a person may have stored as a plain list of collapsed fields. */
const BEFORE_433: readonly FilterField[] = ['status', 'priority', 'label', 'assignee', 'project'];

const KEY = 'thrustq:filter-sections';

/**
 * The collapsed fields in the stored text: `{"collapsed":[…]}`. A plain list (what the five sections of before #433
 * stored) still reads, and the sections that came later start collapsed in it, since the person never saw them. Anything
 * this build doesn't understand (nothing stored, other JSON, a field that was renamed) is the default, so a stale or
 * edited value never breaks the panel; known fields in an otherwise odd value still count.
 */
export function parseCollapsed(raw: string | null | undefined): readonly FilterField[] {
  if (!raw) return DEFAULT_COLLAPSED;
  try {
    const value: unknown = JSON.parse(raw);
    if (Array.isArray(value)) {
      return FILTER_FIELDS.filter((field) => value.includes(field) || !BEFORE_433.includes(field));
    }
    const stored = value as { collapsed?: unknown; open?: unknown } | null;
    const list = stored?.collapsed;
    if (typeof value !== 'object' || !Array.isArray(list)) return DEFAULT_COLLAPSED;
    const open = Array.isArray(stored?.open) ? stored.open : [];
    return FILTER_FIELDS.filter((field) =>
      ADDED_LATER.includes(field) ? !open.includes(field) : list.includes(field),
    );
  } catch {
    return DEFAULT_COLLAPSED;
  }
}

/** The text to store for these collapsed fields, in the panel's order. */
export function serializeCollapsed(collapsed: readonly FilterField[]): string {
  const open = ADDED_LATER.filter((field) => !collapsed.includes(field));
  return JSON.stringify({
    collapsed: FILTER_FIELDS.filter((field) => collapsed.includes(field)),
    ...(open.length > 0 ? { open } : {}),
  });
}

const listeners = new Set<() => void>();
/** Where storage can't be written, the choice is kept here, so the sections still fold until the page closes. */
let fallback: string | null = null;

function readRaw(): string | null {
  if (fallback !== null) return fallback;
  try {
    return window.localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

function writeRaw(raw: string): void {
  try {
    window.localStorage.setItem(KEY, raw);
    fallback = null;
  } catch {
    fallback = raw;
  }
  for (const listener of listeners) listener();
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  // Another tab changing it.
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === KEY) onChange();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener('storage', onStorage);
  };
}

/** Forgets what was kept: for tests, which share one `window`. */
export function resetCollapsedForTests(): void {
  fallback = null;
  for (const listener of listeners) listener();
}

/**
 * The collapsed sections and a way to fold one. The server and the first client render show the default (storage is
 * not there yet); what was remembered takes over right after hydration.
 */
export function useCollapsedSections() {
  const raw = useSyncExternalStore(subscribe, readRaw, () => null);
  const collapsed = parseCollapsed(raw);
  return {
    isCollapsed: (field: FilterField) => collapsed.includes(field),
    toggle: (field: FilterField) =>
      writeRaw(
        serializeCollapsed(collapsed.includes(field) ? collapsed.filter((f) => f !== field) : [...collapsed, field]),
      ),
  };
}

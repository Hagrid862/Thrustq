'use client';

import { useCallback, useEffect, useRef } from 'react';
import { signOutMark } from './auth/sign-out-state';
import { forgetKeptForm, keepForm } from './kept-forms';
import { useSyncIdentity } from './sync/provider';
import { KEEP_FORMS_EVENT } from './sync/upgrade';

/**
 * Keeps what a form holds when the page is about to load again (`KEEP_FORMS_EVENT`). `value` answers `null` while there
 * is nothing to keep. Returns how to forget it: call that when the person sends or closes the form. The person is the
 * one the copy last had: a copy taken off screen for the load still names the owner.
 */
export function useKeptForm(name: string, value: () => object | null): () => void {
  const identity = useSyncIdentity();
  const owner = useRef(identity);
  if (identity) owner.current = identity;
  const since = useRef<string | null>(null);
  const read = useRef(value);
  read.current = value;

  useEffect(() => {
    since.current = signOutMark();
    const keep = () => {
      const kept = owner.current && read.current();
      if (owner.current && kept) keepForm(owner.current, name, kept, since.current);
    };
    window.addEventListener(KEEP_FORMS_EVENT, keep);
    return () => window.removeEventListener(KEEP_FORMS_EVENT, keep);
  }, [name]);

  return useCallback(() => {
    if (owner.current) forgetKeptForm(owner.current, name);
  }, [name]);
}

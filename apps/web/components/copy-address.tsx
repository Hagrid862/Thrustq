'use client';

import { IconCopy } from '@tabler/icons-react';
import { useSyncExternalStore } from 'react';
import { copyWithToast } from '../lib/issue/copy';
import { Button } from './button';
import { TextInput } from './text-input';

const subscribe = () => () => {};

/** An address of this app, whole, in a read-only field with "Copy" beside it. */
export function CopyAddress({ path, label, copied }: { path: string; label: string; copied: string }) {
  // The server can't know the address people open: it is the path alone until the browser takes over.
  const origin = useSyncExternalStore(
    subscribe,
    () => window.location.origin,
    () => '',
  );
  const address = `${origin}${path}`;
  return (
    <div className="flex items-center gap-8">
      <TextInput
        readOnly
        aria-label={label}
        value={address}
        className="min-w-0 flex-1"
        onFocus={(event) => event.currentTarget.select()}
      />
      <Button variant="secondary" icon={IconCopy} onClick={() => void copyWithToast(address, copied)}>
        Copy
      </Button>
    </div>
  );
}

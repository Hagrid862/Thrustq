'use client';

import { SyncIndicator } from '../../../../components/sync-indicator';
import type { SyncStatusState } from '../../../../lib/sync/status';
import { Row, Specimen } from '../specimen';

const states: SyncStatusState[] = ['offline', 'syncing', 'error', 'idle'];

export default function SyncIndicatorSection() {
  return (
    <Specimen title="Sync indicator">
      {states.map((state) => (
        <Row key={state} label={state === 'idle' ? 'idle (renders nothing)' : state}>
          <div className="flex min-h-10 w-60 items-center rounded-lg bg-surface-group-header px-3 py-1">
            <SyncIndicator state={state} />
          </div>
        </Row>
      ))}
    </Specimen>
  );
}

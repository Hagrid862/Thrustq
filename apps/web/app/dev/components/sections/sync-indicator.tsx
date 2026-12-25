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
          <div className="w-240 rounded-8 border border-transparent bg-surface-raised px-12 py-4 shadow-card">
            <SyncIndicator state={state} />
          </div>
        </Row>
      ))}
    </Specimen>
  );
}

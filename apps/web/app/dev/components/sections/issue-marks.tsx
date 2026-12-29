'use client';

import type { SlaTimes } from '@thrustq/shared';
import { useState } from 'react';
import { BlockedMark } from '../../../../components/blocked-mark';
import { SlaBadge } from '../../../../components/sla-badge';
import { Row, Specimen } from '../specimen';

const HOUR = 3_600_000;

/** An SLA that breaches `hours` from now, started two days ago. */
const due = (now: number, hours: number, completed = false): SlaTimes => ({
  sla_started_at: new Date(now - 48 * HOUR).toISOString(),
  sla_breaches_at: new Date(now + hours * HOUR).toISOString(),
  sla_completed_at: completed ? new Date(now).toISOString() : null,
});

export default function IssueMarksSection() {
  const [now] = useState(Date.now);
  return (
    <Specimen title="Issue marks">
      <Row label="blocked">
        <BlockedMark />
      </Row>
      <Row label="SLA">
        <SlaBadge times={due(now, 72)} />
        <SlaBadge times={due(now, 2)} />
        <SlaBadge times={due(now, -5)} />
        <SlaBadge times={due(now, 6, true)} />
        <SlaBadge times={due(now, -3, true)} />
      </Row>
    </Specimen>
  );
}

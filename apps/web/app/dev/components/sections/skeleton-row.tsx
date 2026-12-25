'use client';

import { useState } from 'react';
import { Button } from '../../../../components/button';
import { SkeletonList } from '../../../../components/skeleton-list';
import { SkeletonRow } from '../../../../components/skeleton-row';
import { Row, Specimen } from '../specimen';

export default function SkeletonRowSection() {
  const [load, setLoad] = useState(0);

  return (
    <Specimen title="Skeleton rows">
      <div className="rounded-12 border border-transparent bg-surface-panel p-6 shadow-card">
        <SkeletonRow title="long" />
        <SkeletonRow title="medium" />
        <SkeletonRow title="short" />
      </div>
      <Row label="after 150 ms">
        <Button size="small" onClick={() => setLoad((count) => count + 1)}>
          Load again
        </Button>
      </Row>
      <SkeletonList key={load} rows={4} />
    </Specimen>
  );
}

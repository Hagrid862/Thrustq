'use client';

import { IconPlus } from '@tabler/icons-react';
import { useState } from 'react';
import { Appear } from '../../../../components/appear';
import { Button } from '../../../../components/button';
import { CountPill } from '../../../../components/count-pill';
import { FoldList } from '../../../../components/fold-list';
import { BlockHeader, blockRowClass } from '../../../../components/issue-block';
import { Specimen } from '../specimen';

const keyOf = (id: number) => String(id);

/** A block of the issue page: with no row yet its button stands alone, the bar comes with the first one. */
export default function IssueBlockSection() {
  const [rows, setRows] = useState<readonly number[]>([]);

  return (
    <Specimen title="Issue block">
      <div className="flex flex-col gap-1">
        <BlockHeader
          id="dev-block"
          title={rows.length > 0 ? 'Sub-issues' : undefined}
          count={<CountPill>{rows.length}</CountPill>}
        >
          <Button
            size="small"
            variant="text"
            icon={IconPlus}
            className="ml-auto"
            onClick={() => setRows((all) => [...all, (all.at(-1) ?? 0) + 1])}
          >
            Add sub-issue
          </Button>
          <Appear>
            {rows.length > 0 && (
              <span className="flex motion-item [--collapse-gap:--spacing(2)]">
                <Button size="small" variant="text" onClick={() => setRows([])}>
                  Remove all
                </Button>
              </span>
            )}
          </Appear>
        </BlockHeader>
        <FoldList items={rows} keyOf={keyOf} aria-label="Sub-issues">
          {(id) => <div className={blockRowClass}>WEB-{42 + id}</div>}
        </FoldList>
      </div>
    </Specimen>
  );
}

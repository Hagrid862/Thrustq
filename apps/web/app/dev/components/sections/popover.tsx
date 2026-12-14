'use client';

import { useState } from 'react';
import { Button } from '../../../../components/button';
import { Checkbox } from '../../../../components/checkbox';
import { Popover } from '../../../../components/popover';
import { Row, Specimen } from '../specimen';

export default function PopoverSection() {
  const [open, setOpen] = useState(false);
  return (
    <Specimen title="Popover">
      <Row label="panel">
        <Popover
          trigger={<Button size="small">Filter</Button>}
          label="Filters"
          className="flex w-240 flex-col gap-8 p-12"
        >
          <p className="text-small text-text-tertiary">Tab stays inside; Esc or a click outside closes it.</p>
          <Checkbox label="Only my issues" />
          <Checkbox label="Show sub-issues" />
        </Popover>
      </Row>
      <Row label="controlled">
        <Popover
          open={open}
          onOpenChange={setOpen}
          trigger={<Button size="small">Display</Button>}
          label="Display options"
          side="bottom"
          align="end"
          className="flex w-240 flex-col gap-12 p-12"
        >
          <p className="text-body text-text-primary">Values apply at once.</p>
          <Button variant="primary" size="small" onClick={() => setOpen(false)}>
            Show 12 issues
          </Button>
        </Popover>
      </Row>
    </Specimen>
  );
}

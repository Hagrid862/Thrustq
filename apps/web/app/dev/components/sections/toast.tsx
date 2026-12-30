'use client';

import { Button } from '../../../../components/button';
import { Toast } from '../../../../components/toast';
import { toast } from '../../../../lib/toast';
import { Row, Specimen } from '../specimen';

const created = 'WEB-43 created';
const refused = 'Couldn’t save WEB-42: you no longer have access.';
const open = { label: 'Open', onClick: () => toast('Opened WEB-43') };

export default function ToastSection() {
  return (
    <Specimen title="Toast">
      <Row label="message">
        <Toast text="Link copied" className="w-90 max-w-full" />
        <Button size="small" onClick={() => toast('Link copied')}>
          Raise
        </Button>
      </Row>
      <Row label="action">
        <Toast text={created} action={open} className="w-90 max-w-full" />
        <Button size="small" onClick={() => toast(created, { action: open })}>
          Raise
        </Button>
      </Row>
      <Row label="rollback">
        <Toast kind="rollback" text={refused} className="w-90 max-w-full" />
        <Button size="small" onClick={() => toast(refused, { kind: 'rollback' })}>
          Raise
        </Button>
      </Row>
      {/* The viewport is the root layout's, once for the whole app. */}
    </Specimen>
  );
}

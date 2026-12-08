'use client';

import { Button } from '../../../../components/button';
import { ConfirmDialog } from '../../../../components/confirm-dialog';
import { toast } from '../../../../lib/toast';
import { Row, Specimen } from '../specimen';

/** Pretends to call the server for a second. */
const slow = () => new Promise<void>((resolve) => setTimeout(resolve, 1000));

export default function ConfirmDialogSection() {
  return (
    <Specimen title="Confirm dialog">
      <Row label="confirm">
        <ConfirmDialog
          trigger={<Button size="small">Make public</Button>}
          title="Make Web public?"
          confirmLabel="Make public"
          onConfirm={() => {
            toast('Web is public');
          }}
        >
          Everyone in the workspace will see its 42 issues.
        </ConfirmDialog>
      </Row>
      <Row label="destructive">
        <ConfirmDialog
          tone="danger"
          trigger={<Button size="small">Remove Ana</Button>}
          title="Remove Ana?"
          confirmLabel="Remove Ana"
          onConfirm={slow}
        >
          Ana will lose access to 3 private projects. 12 issues will be unassigned.
        </ConfirmDialog>
      </Row>
      <Row label="offline">
        <ConfirmDialog
          tone="danger"
          trigger={<Button size="small">Delete comment</Button>}
          title="Delete this comment?"
          confirmLabel="Delete comment"
          unavailable="Needs a connection"
          onConfirm={() => {}}
        >
          It will be gone for everyone in the issue.
        </ConfirmDialog>
      </Row>
    </Specimen>
  );
}

'use client';

import { Dialog } from '@base-ui/react/dialog';
import { useState } from 'react';
import { Button } from '../../../../components/button';
import { Checkbox } from '../../../../components/checkbox';
import { Field } from '../../../../components/field';
import { formDialog, scrimClass } from '../../../../components/overlay';
import { TextInput } from '../../../../components/text-input';
import { Row, Specimen } from '../specimen';

/** The dialog of the app's own forms: in the middle, a sheet from the bottom on a phone. */
export default function FormDialogSection() {
  const [open, setOpen] = useState(false);

  return (
    <Specimen title="Form dialog">
      <Row label="dialog">
        <Dialog.Root open={open} onOpenChange={setOpen}>
          <Dialog.Trigger render={<Button size="small">New webhook</Button>} />
          <Dialog.Portal>
            <Dialog.Backdrop className={scrimClass} />
            <Dialog.Popup aria-modal="true" className={formDialog}>
              <Dialog.Title className="m-0 text-section text-text-primary">New webhook</Dialog.Title>
              <form
                className="mt-4 flex flex-col gap-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  setOpen(false);
                }}
              >
                <Field label="Address" hint="We send a POST request there">
                  <TextInput type="url" placeholder="https://example.com/hook" />
                </Field>
                <Checkbox label="Send issue changes" defaultChecked />
                <div className="flex justify-end gap-2">
                  <Dialog.Close render={<Button variant="text">Cancel</Button>} />
                  <Button type="submit" variant="primary">
                    Create webhook
                  </Button>
                </div>
              </form>
            </Dialog.Popup>
          </Dialog.Portal>
        </Dialog.Root>
      </Row>
    </Specimen>
  );
}

'use client';

import { useState } from 'react';
import { Fold } from '../../../../components/appear';
import { Button } from '../../../../components/button';
import { FoldList } from '../../../../components/fold-list';
import { FormMessage } from '../../../../components/form-message';
import { StepSwap } from '../../../../components/step-swap';
import { Row, Specimen } from '../specimen';

type Item = { id: number };

const keyOf = (item: Item) => String(item.id);

/** A list whose rows open as they come and fold away as they leave. */
function Rows() {
  const [items, setItems] = useState<readonly Item[]>([{ id: 1 }, { id: 2 }]);
  return (
    <>
      <Row label="fold list">
        <Button size="small" onClick={() => setItems((all) => [...all, { id: (all.at(-1)?.id ?? 0) + 1 }])}>
          Add a row
        </Button>
        <Button size="small" variant="text" onClick={() => setItems((all) => all.slice(0, -1))}>
          Remove the last
        </Button>
      </Row>
      <FoldList items={items} keyOf={keyOf} aria-label="Example rows">
        {(item) => <div className="mb-1 rounded-lg bg-surface-group-header px-4 py-2">Row {item.id}</div>}
      </FoldList>
    </>
  );
}

const steps = ['email', 'code'] as const;

export default function MotionSection() {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const [step, setStep] = useState<(typeof steps)[number]>('email');

  return (
    <Specimen title="Coming and going">
      <div>
        <Row label="fold">
          <Button size="small" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
            {open ? 'Close' : 'Open'}
          </Button>
        </Row>
        <Fold className="pt-3">
          {open ? <p className="rounded-lg bg-surface-group-header p-4">It opens its height and folds away.</p> : null}
        </Fold>
      </div>
      <Rows />
      <Row label="form message">
        <div className="flex flex-col items-start gap-4">
          <Button size="small" onClick={() => setFailed((value) => !value)}>
            {failed ? 'Clear' : 'Fail'}
          </Button>
          <FormMessage>{failed && 'This couldn’t be saved. Try again.'}</FormMessage>
        </div>
      </Row>
      <Row label="step swap">
        <Button size="small" onClick={() => setStep((value) => (value === 'email' ? 'code' : 'email'))}>
          Next step
        </Button>
      </Row>
      <div className="max-w-90 rounded-lg bg-surface-group-header p-4">
        <StepSwap step={step}>
          {step === 'email' ? (
            <p>Enter your email address.</p>
          ) : (
            <p>
              Check your inbox. We sent a six-digit code to ana@example.com. It works once, and for ten minutes only.
            </p>
          )}
        </StepSwap>
      </div>
    </Specimen>
  );
}

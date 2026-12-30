'use client';

import { type AriaAttributes, createContext, type ReactNode, useContext, useId } from 'react';
import { cx } from '../lib/cx';
import { Fold } from './appear';

type FieldContextValue = {
  /** The control's id, which the label points at. */
  id: string;
  /** The hint or error message id. */
  messageId: string | undefined;
  invalid: boolean;
  disabled: boolean;
};

const FieldContext = createContext<FieldContextValue | null>(null);

type ControlProps = {
  id?: string;
  disabled?: boolean;
  'aria-describedby'?: string;
  'aria-invalid'?: AriaAttributes['aria-invalid'];
};

/**
 * Wires a control to the `Field` around it: the field's id (so the label names it), `disabled`,
 * `aria-invalid` while there is an error and `aria-describedby` pointing at the hint or error.
 * Outside a field the props come back unchanged. `TextInput` and `Textarea` call it; so does any
 * other control that can sit in a field.
 */
export function useFieldControl<Props extends ControlProps>(props: Props): Props {
  const field = useContext(FieldContext);
  if (!field) return props;
  return {
    ...props,
    id: field.id,
    disabled: field.disabled || props.disabled,
    'aria-invalid': field.invalid ? true : props['aria-invalid'],
    'aria-describedby': cx(field.messageId, props['aria-describedby']) || undefined,
  };
}

type Props = {
  /** The visible label. Every input has one (accessibility.md); a placeholder never replaces it. */
  label: ReactNode;
  /** Shown under the control while there is no error, `text/tertiary`. */
  hint?: ReactNode;
  /**
   * Figma `State=error`: the message replaces the hint, in `danger/text`, and the control gets
   * `aria-invalid` and the red edge. Say what to do ("Use 2–5 letters"). Set it on blur or submit,
   * not on every keystroke.
   */
  error?: ReactNode;
  /** Disables the control and dims the label. */
  disabled?: boolean;
  /** The control's id; generated when left out. */
  id?: string;
  /** One control: `TextInput`, `Textarea` or another control that calls `useFieldControl`. */
  children: ReactNode;
  /** Layout only. */
  className?: string;
};

/** `field` (components.md, #34): label above the control, hint or error below. */
export function Field({ label, hint, error, disabled = false, id, children, className }: Props) {
  const generatedId = useId();
  const controlId = id ?? generatedId;
  const invalid = error != null && error !== false && error !== '';
  const message = invalid ? error : hint;
  const messageId = message != null && message !== false && message !== '' ? `${controlId}-message` : undefined;

  return (
    <div className={cx('flex flex-col', className)}>
      <label
        htmlFor={controlId}
        className={cx('mb-1.5 self-start text-small-medium', disabled ? 'text-text-disabled' : 'text-text-secondary')}
      >
        {label}
      </label>
      <FieldContext value={{ id: controlId, messageId, invalid, disabled }}>{children}</FieldContext>
      {/* A hint or an error that comes while the form is open folds in under the control. */}
      <Fold className="pt-1.5">
        {messageId && (
          <p
            id={messageId}
            className={cx(
              'text-small',
              invalid ? 'text-danger-text' : disabled ? 'text-text-disabled' : 'text-text-tertiary',
            )}
          >
            {message}
          </p>
        )}
      </Fold>
    </div>
  );
}

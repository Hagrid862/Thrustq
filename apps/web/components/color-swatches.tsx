'use client';

import { IconCheck } from '@tabler/icons-react';
import type { LabelColor } from '@thrustq/shared';
import { useId } from 'react';
import { cx } from '../lib/cx';
import { Icon } from './icon';
import { LabelDot } from './label-chip';

/** The name of a label colour, as it is said and shown. */
export const colorName = (color: LabelColor) => `${color[0]?.toUpperCase()}${color.slice(1)}`;

export type Swatch<Value extends string> = {
  value: Value;
  /** The colour's name: the swatch's accessible name and its tooltip, and what stands beside "Color". */
  name: string;
  /** The label colour that fills the circle. Without it the circle shows `children` ("Default"). */
  color?: LabelColor;
  children?: React.ReactNode;
};

/**
 * A colour picked by sight: a row of round swatches, native radio buttons underneath. The chosen one has a ring and a
 * check, and its name stands beside the legend, so neither the choice nor the colour is told by colour alone.
 */
export function ColorSwatches<Value extends string>({
  label = 'Color',
  swatches,
  value,
  onChange,
}: {
  label?: string;
  swatches: readonly Swatch<Value>[];
  value: Value;
  onChange: (value: Value) => void;
}) {
  const name = useId();
  const chosen = swatches.find((swatch) => swatch.value === value)?.name;
  return (
    <fieldset className="m-0 flex flex-col gap-6 border-0 p-0">
      <legend className="mb-6 p-0 text-small-medium text-text-secondary">
        {label}
        <span aria-hidden className="font-normal text-text-tertiary">{` · ${chosen}`}</span>
      </legend>
      <div className="flex flex-wrap gap-8">
        {swatches.map((swatch) => (
          <label
            key={swatch.value}
            title={swatch.name}
            className={cx(
              'relative grid size-28 cursor-pointer place-items-center rounded-full max-md:size-36',
              'has-checked:outline-2 has-checked:outline-text-primary has-checked:outline-offset-1 has-checked:outline-solid',
              'has-focus-visible:outline-2 has-focus-visible:outline-accent-focus has-focus-visible:outline-offset-2 has-focus-visible:outline-solid',
              !swatch.color && 'bg-surface-chip',
            )}
          >
            <input
              type="radio"
              name={name}
              value={swatch.value}
              checked={swatch.value === value}
              onChange={() => onChange(swatch.value)}
              aria-label={swatch.name}
              className="peer absolute inset-0 size-full cursor-pointer appearance-none rounded-full outline-none"
            />
            {swatch.color ? (
              <LabelDot color={swatch.color} className="pointer-events-none size-full" />
            ) : (
              <span aria-hidden className="pointer-events-none grid place-items-center">
                {swatch.children}
              </span>
            )}
            <span
              aria-hidden
              className="pointer-events-none absolute hidden size-16 place-items-center rounded-full bg-surface-panel text-text-primary peer-checked:grid"
            >
              <Icon as={IconCheck} size={12} />
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

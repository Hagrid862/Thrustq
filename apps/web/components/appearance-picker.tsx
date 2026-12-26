'use client';

/** The icon and the color of a thing (a project, an initiative, a document), picked from a grid and swatches. */
import { type LabelColor, labelColorSchema, type ProjectIcon, projectIconSchema } from '@thrustq/shared';
import type { ReactElement } from 'react';
import { cx } from '../lib/cx';
import { Button } from './button';
import { Icon } from './icon';
import { Popover } from './popover';
import { projectIconColors, projectIcons } from './project-icon';

/** One cell of the grid or the row of swatches. */
export const appearanceChoiceClass =
  'touch-target flex size-button items-center justify-center rounded-8 hover:bg-surface-overlay-hover focus-visible:outline-1 focus-visible:outline-accent-focus focus-visible:outline-solid';

export const colorName = (color: string) => `${color.charAt(0).toUpperCase()}${color.slice(1)}`;

type Props = {
  icon: string | null;
  color: LabelColor | null;
  onChange: (change: { icon?: ProjectIcon | null; color?: LabelColor | null }) => void;
  trigger: ReactElement;
  disabled?: boolean;
};

export function AppearancePicker({ icon, color, onChange, trigger, disabled }: Props) {
  return (
    <Popover label="Icon and color" className="flex w-200 flex-col gap-8 p-8" trigger={trigger} disabled={disabled}>
      <fieldset className="m-0 grid grid-cols-[repeat(4,auto)] justify-between gap-y-4 border-0 p-0">
        <legend className="sr-only">Icon</legend>
        {projectIconSchema.options.map((value) => (
          <button
            key={value}
            type="button"
            aria-label={projectIcons[value].name}
            title={projectIcons[value].name}
            aria-pressed={icon === value}
            onClick={() => onChange({ icon: value })}
            className={cx(appearanceChoiceClass, icon === value && 'bg-surface-overlay-pressed shadow-control')}
          >
            <Icon as={projectIcons[value].icon} />
          </button>
        ))}
      </fieldset>
      <fieldset className="m-0 flex justify-between border-0 p-0">
        <legend className="sr-only">Color</legend>
        {labelColorSchema.options.map((value) => (
          <button
            key={value}
            type="button"
            aria-label={colorName(value)}
            title={colorName(value)}
            aria-pressed={color === value}
            onClick={() => onChange({ color: value })}
            className={cx(appearanceChoiceClass, color === value && 'bg-surface-overlay-pressed shadow-control')}
          >
            <span aria-hidden className={cx('size-12 rounded-full bg-current', projectIconColors[value])} />
          </button>
        ))}
      </fieldset>
      <Button
        variant="text"
        size="small"
        disabled={icon === null && color === null}
        onClick={() => onChange({ icon: null, color: null })}
      >
        Use the default
      </Button>
    </Popover>
  );
}

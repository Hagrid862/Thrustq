'use client';

import { IconAdjustmentsHorizontal, IconCheck, IconChevronDown } from '@tabler/icons-react';
import { DISPLAY_ORDERINGS, DISPLAY_PROPERTIES, type DisplayOptions, type DisplayProperty } from '@thrustq/shared';
import { useMemo, useState } from 'react';
import type { CommandSource } from '../lib/command-menu/commands';
import { cx } from '../lib/cx';
import {
  DIRECTION_NAMES,
  type DisplayLayout,
  effectiveGrouping,
  GROUPING_NAMES,
  groupingsFor,
  ORDERING_NAMES,
  PROPERTY_NAMES,
  type ScopeKind,
  showsEmptyGroups,
  visibleProperties,
} from '../lib/display/options';
import type { DisplayState } from '../lib/display/use-display-options';
import { useEstimatesInUse } from '../lib/issue/use-estimate-scale';
import { useShortcut } from '../lib/shortcuts/hooks';
import { useNoBoard } from '../lib/use-phone';
import { Button } from './button';
import { useRegisterCommands } from './command-menu-provider';
import { Icon } from './icon';
import { Popover } from './popover';
import { layoutOptions } from './project-header';
import { SegmentedControl } from './segmented-control';
import { textControlEdge } from './text-input';
import { Toggle } from './toggle';

type Props = {
  /** The page's options and how to change them (`useDisplayOptions`). */
  display: DisplayState;
  /** What the page lists, which decides the groupings it offers. */
  kind: ScopeKind;
  layout: DisplayLayout;
  /** Changes List | Board: offered in the panel where the header has no room for its switch. */
  onLayoutChange?: (layout: DisplayLayout) => void;
};

function Choice<Value extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: Value;
  options: readonly (readonly [Value, string])[];
  onChange: (value: Value) => void;
}) {
  return (
    <label className="flex items-center justify-between gap-12">
      <span className="text-small text-text-secondary">{label}</span>
      <span className="relative flex">
        <select
          value={value}
          onChange={(event) => onChange(event.target.value as Value)}
          className={cx(
            'h-button w-160 select-menu cursor-pointer pr-28 pl-8 text-small max-md:h-44 max-md:text-body',
            textControlEdge,
            'hover:border-b-text-tertiary focus-visible:outline-2 focus-visible:outline-accent-focus focus-visible:outline-offset-2 focus-visible:outline-solid',
          )}
        >
          {options.map(([option, name]) => (
            <option key={option} value={option}>
              {name}
            </option>
          ))}
        </select>
        <Icon
          as={IconChevronDown}
          size={14}
          className="pointer-events-none absolute top-1/2 right-8 -translate-y-1/2 text-text-tertiary"
        />
      </span>
    </label>
  );
}

function Properties({ display, kind, layout }: Props) {
  const page = { kind, layout, grouping: effectiveGrouping(display.options.group_by, kind, layout) };
  const visible = visibleProperties(display.options, page);
  // "Estimate" is offered only where a team uses estimates: there is nothing to show otherwise, and an API from before
  // them refuses the key in a saved view.
  const estimates = useEstimatesInUse();
  const toggle = (property: DisplayProperty) => {
    const next = !visible[property];
    const properties = { ...display.options.properties };
    // Back to what the page starts with: the choice is forgotten, so the options count as unchanged again.
    if (next === visibleProperties(display.base, page)[property]) {
      const start = display.base.properties[property];
      if (start === undefined) delete properties[property];
      else properties[property] = start;
    } else {
      properties[property] = next;
    }
    display.update({ properties });
  };
  return (
    <fieldset className="m-0 flex flex-col gap-8 border-0 p-0">
      <legend className="mb-8 p-0 text-small text-text-secondary">Properties</legend>
      <div className="flex flex-wrap gap-6">
        {DISPLAY_PROPERTIES.filter((property) => property !== 'estimate' || estimates).map((property) => (
          <button
            key={property}
            type="button"
            aria-pressed={visible[property]}
            onClick={() => toggle(property)}
            className={cx(
              'touch-target inline-flex h-24 items-center gap-4 rounded-full border border-transparent px-8 text-small outline-none',
              'focus-visible:outline-2 focus-visible:outline-accent-focus focus-visible:outline-solid',
              // On is the chip with a check, off has no fill: never the fill alone.
              visible[property]
                ? 'bg-surface-chip text-text-primary hover:bg-surface-chip-button-hover'
                : 'text-text-tertiary hover:bg-surface-chip-hover',
            )}
          >
            {visible[property] && <Icon as={IconCheck} size={12} />}
            {PROPERTY_NAMES[property]}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function DisplayPanel({ display, kind, layout, onLayoutChange }: Props) {
  const { options, update } = display;
  // Offered where a team estimates, or where it is what the page does already (a saved view).
  const estimates = useEstimatesInUse();
  const offered = (value: string, chosen: string) => value !== 'estimate' || estimates || chosen === 'estimate';
  const noBoard = useNoBoard();
  const grouping = effectiveGrouping(options.group_by, kind, layout);
  const direction = DIRECTION_NAMES[options.order_by];
  return (
    <div className="flex flex-col gap-12">
      {/* From 480 px up the header has the switch (`ProjectViews`), and phone web has no board. */}
      {onLayoutChange && !noBoard && (
        <div className="flex items-center justify-between gap-12 min-[480px]:hidden">
          <span aria-hidden className="text-small text-text-secondary">
            Layout
          </span>
          <SegmentedControl label="Layout" options={layoutOptions} value={layout} onValueChange={onLayoutChange} />
        </div>
      )}
      <Choice
        label={layout === 'board' ? 'Columns' : 'Grouping'}
        value={grouping}
        options={groupingsFor(kind, layout)
          .filter((value) => offered(value, grouping))
          .map((value) => [value, GROUPING_NAMES[value]] as const)}
        onChange={(group_by) => update({ group_by })}
      />
      <Choice<DisplayOptions['order_by']>
        label="Ordering"
        value={options.order_by}
        options={DISPLAY_ORDERINGS.filter((value) => offered(value, options.order_by)).map(
          (value) => [value, ORDERING_NAMES[value]] as const,
        )}
        // A new ordering starts in its own direction.
        onChange={(order_by) => update({ order_by, reverse: false })}
      />
      <Choice
        label="Direction"
        value={options.reverse ? 'reverse' : 'normal'}
        options={[
          ['normal', direction[0]],
          ['reverse', direction[1]],
        ]}
        onChange={(value) => update({ reverse: value === 'reverse' })}
      />
      <Toggle
        label="Show completed"
        checked={options.show_completed}
        onChange={(event) => update({ show_completed: event.target.checked })}
      />
      {grouping !== 'none' && (
        <Toggle
          label={layout === 'board' ? 'Show empty columns' : 'Show empty groups'}
          checked={showsEmptyGroups(options, grouping, { kind, layout })}
          onChange={(event) => update({ show_empty_groups: event.target.checked })}
        />
      )}
      <Properties display={display} kind={kind} layout={layout} />
      {display.changed && (
        <Button variant="text" size="small" className="self-start" onClick={display.reset}>
          Reset to default
        </Button>
      )}
    </div>
  );
}

/**
 * The header's "Display" button and its panel (#694, F9): grouping, ordering, what to leave out and what a row or card
 * shows. A change applies at once and is remembered in this browser.
 */
export function DisplayButton({ display, kind, layout, onLayoutChange }: Props) {
  const [open, setOpen] = useState(false);
  // `⇧V` and the command menu open the panel too (#775).
  // Only opens: the open panel is an overlay, so the key never reaches the page to close it (`Esc` does).
  useShortcut('view.display', () => setOpen(true));
  const source = useMemo<CommandSource>(
    () => ({
      id: 'display-options',
      commands: [
        {
          id: 'display-options',
          title: 'Display options…',
          group: 'actions',
          icon: IconAdjustmentsHorizontal,
          shortcut: 'view.display',
          keywords: ['group', 'order', 'sort', 'columns', 'properties'],
          run: (menu) => {
            // As for "Filter…": the menu gives focus back after `afterClose`, so wait a frame.
            menu.afterClose(() => requestAnimationFrame(() => setOpen(true)));
            menu.close();
          },
        },
      ],
    }),
    [],
  );
  useRegisterCommands(source);
  return (
    <Popover
      label="Display options"
      open={open}
      onOpenChange={setOpen}
      align="end"
      className="w-320 p-16"
      sheet
      trigger={
        <Button
          variant="text"
          title="Display"
          icon={IconAdjustmentsHorizontal}
          shortcut="view.display"
          className={cx(
            'pr-8! max-md:min-w-40 max-md:justify-center',
            // Changed options: a fill, an accent icon and a dot, so the state doesn't depend on color or a faint fill.
            display.changed &&
              'relative bg-surface-selected [&_svg]:text-accent-text after:absolute after:-top-2 after:-right-2 after:size-6 after:rounded-full after:bg-accent-focus',
          )}
        >
          {/* Narrow headers have the icon only, as the Filter button does (#447). */}
          <span className="max-md:sr-only max-xl:in-data-compact:sr-only">Display</span>
        </Button>
      }
    >
      <DisplayPanel display={display} kind={kind} layout={layout} onLayoutChange={onLayoutChange} />
    </Popover>
  );
}

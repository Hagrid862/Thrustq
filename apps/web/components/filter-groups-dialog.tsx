'use client';

import { Dialog } from '@base-ui/react/dialog';
import { IconCheck, IconChevronDown, IconPlus, IconX } from '@tabler/icons-react';
import {
  type IssueFilterOperator,
  MAX_ISSUE_FILTER_CONDITIONS,
  MAX_ISSUE_FILTER_GROUPS,
  parseIssueFilterDateRange,
} from '@thrustq/shared';
import { useRef, useState } from 'react';
import { cx } from '../lib/cx';
import { FIELD_NAMES, rangeName } from '../lib/filters/chips';
import {
  conditionValues,
  type FilterField,
  type IssueFilterGroup,
  isDateField,
  isRange,
  isSingleChoice,
  makeCondition,
} from '../lib/filters/model';
import type { FilterScope } from '../lib/filters/options';
import { useFieldOptions } from '../lib/filters/section-options';
import type { IssueFiltersState } from '../lib/filters/use-issue-filters';
import { Button } from './button';
import { ContentFilterField } from './content-filter-field';
import { DateRangeFields } from './date-range-fields';
import { Icon } from './icon';
import { IconButton } from './icon-button';
import { levelThree, modalMotion, scrimClass } from './overlay';
import { Popover } from './popover';
import { SegmentedControl } from './segmented-control';
import { Select } from './select';
import { textControlEdge } from './text-input';

/** A condition being edited: the values as the web writes them, maybe none yet. */
type Row = { id: number; field: FilterField; op: IssueFilterOperator; values: readonly string[] };
type Draft = { id: number; match: 'all' | 'any'; rows: Row[]; groups: Draft[] };

let nextId = 0;
const newId = () => ++nextId;

const newRow = (field: FilterField): Row => ({ id: newId(), field, op: 'is_any_of', values: [] });
const newDraft = (field: FilterField): Draft => ({ id: newId(), match: 'any', rows: [newRow(field)], groups: [] });

function draftOf(group: IssueFilterGroup): Draft {
  return {
    id: newId(),
    match: group.match,
    rows: group.conditions.map((condition) => ({
      id: newId(),
      field: condition.field,
      op: condition.op,
      values: conditionValues(condition),
    })),
    groups: (group.groups ?? []).map(draftOf),
  };
}

const takesValues = (op: IssueFilterOperator) => op === 'is_any_of' || op === 'is_none_of';

/** The group a draft says: a condition with nothing chosen is left out, as an empty group is by the filter itself. */
function groupOf(draft: Draft): IssueFilterGroup {
  return {
    match: draft.match,
    conditions: draft.rows.flatMap((row) =>
      takesValues(row.op) && row.values.length === 0 ? [] : [makeCondition(row.field, row.op, row.values)],
    ),
    groups: draft.groups.map(groupOf),
  };
}

const countRows = (drafts: readonly Draft[]): number =>
  drafts.reduce((sum, draft) => sum + draft.rows.length + countRows(draft.groups), 0);
const countGroups = (drafts: readonly Draft[]): number =>
  drafts.reduce((sum, draft) => sum + 1 + countGroups(draft.groups), 0);

const OPERATOR_NAMES: Record<IssueFilterOperator, string> = {
  is_any_of: 'is',
  is_none_of: 'is not',
  is_empty: 'is empty',
  is_not_empty: 'is not empty',
};
const SET_OPERATORS: readonly IssueFilterOperator[] = ['is_any_of', 'is_none_of'];
const ALL_OPERATORS: readonly IssueFilterOperator[] = ['is_any_of', 'is_none_of', 'is_empty', 'is_not_empty'];
/** A field every issue has a value in can't be empty. */
const MAY_BE_EMPTY: readonly FilterField[] = [
  'label',
  'assignee',
  'cycle',
  'due_date',
  'milestone',
  'parent',
  'relation',
  'estimate',
  'content',
  'completed',
  'sla',
];

const MATCHES = [
  { value: 'all', label: 'Match all' },
  { value: 'any', label: 'Match any' },
] as const;

type FieldOptions = ReturnType<typeof useFieldOptions>;

/** The values of one condition: a button that says what is chosen and opens the checkboxes. */
function RowValues({
  row,
  options,
  onChange,
}: {
  row: Row;
  options: FieldOptions;
  onChange: (values: readonly string[]) => void;
}) {
  // The content texts are typed, so what the condition holds is what there is to choose.
  const listed =
    row.field === 'content'
      ? row.values.map((value) => ({ value, label: value, leading: undefined }))
      : options.optionsOf(row.field, { withNone: false });
  const nameOf = (value: string) => rangeName(value) ?? listed.find((o) => o.value === value)?.label ?? 'Unknown';
  const chosen = row.values.map(nameOf).join(', ');
  const fieldName = FIELD_NAMES[row.field];
  const range = row.values.find(isRange);

  const toggle = (value: string) => {
    if (row.values.includes(value)) return onChange(row.values.filter((v) => v !== value));
    onChange(isSingleChoice(row.field) ? [value] : [...row.values, value]);
  };

  /** Typed for "Contains" and not added with `Enter`: the field goes with the popover, so closing it adds the text. */
  const typed = useRef('');
  const addContent = (text: string) => {
    if (text !== '' && !row.values.includes(text)) toggle(text);
  };

  return (
    <Popover
      onOpenChange={(open) => {
        if (open) return;
        const text = typed.current.trim();
        typed.current = '';
        addContent(text);
      }}
      label={`${fieldName} values`}
      className="flex max-h-[min(320px,60dvh,var(--available-height))]! w-240 flex-col p-4"
      trigger={
        <button
          type="button"
          aria-label={`${fieldName} values: ${chosen || 'none chosen'}`}
          className={cx(
            'flex h-input min-w-0 flex-1 cursor-pointer items-center gap-8 pr-8 pl-8 text-left outline-offset-2 hover:border-b-text-tertiary focus-visible:outline-2 focus-visible:outline-accent-focus max-md:h-44',
            textControlEdge,
          )}
        >
          <span className={cx('min-w-0 flex-1 truncate', chosen ? 'text-text-primary' : 'text-text-tertiary')}>
            {chosen || 'Choose…'}
          </span>
          <Icon as={IconChevronDown} className="shrink-0 text-text-tertiary" />
        </button>
      }
    >
      {listed.map((option) => {
        const checked = row.values.includes(option.value);
        return (
          <label
            key={option.value}
            className="relative flex h-30 shrink-0 cursor-default select-none items-center gap-8 rounded-8 px-8 text-body text-text-primary hover:bg-surface-overlay-hover has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-accent-focus max-md:h-44"
          >
            <input type="checkbox" checked={checked} onChange={() => toggle(option.value)} className="sr-only" />
            {option.leading && (
              <span aria-hidden className="grid size-16 shrink-0 place-items-center">
                {option.leading}
              </span>
            )}
            <span className="min-w-0 flex-1 truncate">{option.label}</span>
            {checked && <Icon as={IconCheck} className="shrink-0 text-accent-text" />}
          </label>
        );
      })}
      {listed.length === 0 && row.field !== 'content' && (
        <p className="m-0 px-8 py-4 text-small text-text-tertiary">Nothing to choose.</p>
      )}
      {row.field === 'content' && (
        <ContentFilterField
          onAdd={addContent}
          onType={(text) => {
            typed.current = text;
          }}
        />
      )}
      {isDateField(row.field) && (
        <DateRangeFields
          name={fieldName}
          direction={row.field === 'due_date' ? 'future' : 'past'}
          value={range === undefined ? undefined : (parseIssueFilterDateRange(range) ?? undefined)}
          onChange={(next) => {
            const kept = isSingleChoice(row.field) ? [] : row.values.filter((value) => !isRange(value));
            onChange(next ? [...kept, `${next.from ?? ''}..${next.to ?? ''}`] : kept);
          }}
        />
      )}
    </Popover>
  );
}

type GroupProps = {
  draft: Draft;
  /** "Group 1", "Group 1.2": how the controls of the group are named. */
  name: string;
  nested: boolean;
  fields: readonly FilterField[];
  options: FieldOptions;
  canAddRow: boolean;
  canAddGroup: boolean;
  onChange: (next: Draft) => void;
  onRemove: () => void;
};

function GroupEditor({ draft, name, nested, fields, options, canAddRow, canAddGroup, onChange, onRemove }: GroupProps) {
  const offered = fields.filter(options.isOffered);
  const first = offered[0] ?? 'status';
  const setRow = (id: number, next: Partial<Row>) =>
    onChange({ ...draft, rows: draft.rows.map((row) => (row.id === id ? { ...row, ...next } : row)) });
  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-8 rounded-12 border border-transparent p-8 shadow-card">
      <legend className="sr-only">{name}</legend>
      <div className="flex items-center gap-8">
        <SegmentedControl
          label={`${name}: match`}
          options={MATCHES}
          value={draft.match}
          onValueChange={(match) => onChange({ ...draft, match })}
        />
        <span className="flex-1" />
        <IconButton icon={IconX} label={`Remove ${name.toLowerCase()}`} onClick={onRemove} className="max-md:size-44" />
      </div>
      {draft.rows.map((row, index) => {
        const which = `${name}, condition ${index + 1}`;
        const operators = MAY_BE_EMPTY.includes(row.field) ? ALL_OPERATORS : SET_OPERATORS;
        return (
          <div key={row.id} className="flex flex-wrap items-center gap-8">
            <Select
              aria-label={`${which}: field`}
              className="w-160 max-md:w-full"
              value={row.field}
              onChange={(event) =>
                setRow(row.id, { field: event.target.value as FilterField, op: 'is_any_of', values: [] })
              }
            >
              {(offered.includes(row.field) ? offered : [...offered, row.field]).map((field) => (
                <option key={field} value={field}>
                  {FIELD_NAMES[field]}
                </option>
              ))}
            </Select>
            <Select
              aria-label={`${which}: operator`}
              className="w-128"
              value={row.op}
              onChange={(event) => setRow(row.id, { op: event.target.value as IssueFilterOperator })}
            >
              {(operators.includes(row.op) ? operators : [...operators, row.op]).map((op) => (
                <option key={op} value={op}>
                  {OPERATOR_NAMES[op]}
                </option>
              ))}
            </Select>
            {takesValues(row.op) ? (
              <RowValues row={row} options={options} onChange={(values) => setRow(row.id, { values })} />
            ) : (
              <span className="flex-1" />
            )}
            <IconButton
              icon={IconX}
              label={`Remove ${which.toLowerCase()}`}
              className="max-md:size-44"
              onClick={() => onChange({ ...draft, rows: draft.rows.filter((other) => other.id !== row.id) })}
            />
          </div>
        );
      })}
      {draft.groups.map((child, index) => (
        <GroupEditor
          key={child.id}
          draft={child}
          name={`${name}.${index + 1}`}
          nested
          fields={fields}
          options={options}
          canAddRow={canAddRow}
          canAddGroup={canAddGroup}
          onChange={(next) =>
            onChange({ ...draft, groups: draft.groups.map((other) => (other.id === child.id ? next : other)) })
          }
          onRemove={() => onChange({ ...draft, groups: draft.groups.filter((other) => other.id !== child.id) })}
        />
      ))}
      <div className="flex flex-wrap gap-8">
        <Button
          variant="text"
          size="small"
          icon={IconPlus}
          disabled={!canAddRow}
          onClick={() => onChange({ ...draft, rows: [...draft.rows, newRow(first)] })}
        >
          Add condition
        </Button>
        {!nested && (
          <Button
            variant="text"
            size="small"
            icon={IconPlus}
            disabled={!canAddRow || !canAddGroup}
            onClick={() => onChange({ ...draft, groups: [...draft.groups, newDraft(first)] })}
          >
            Add group inside
          </Button>
        )}
      </div>
    </fieldset>
  );
}

type Props = {
  state: IssueFiltersState;
  scope: FilterScope;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

/** The inside of the dialog, mounted while it is open: it edits a copy of the groups and applies it at once. */
function Editor({ state, scope, onOpenChange }: Omit<Props, 'open'>) {
  const first: FilterField = state.fields[0] ?? 'status';
  const [drafts, setDrafts] = useState<Draft[]>(() => {
    const groups = state.filters.groups ?? [];
    return groups.length > 0 ? groups.map(draftOf) : [newDraft(first)];
  });
  const selected = drafts
    .flatMap(function rowsOf(draft: Draft): Row[] {
      return [...draft.rows, ...draft.groups.flatMap(rowsOf)];
    })
    .flatMap((row) => row.values.map((value) => ({ field: row.field, value })));
  const options = useFieldOptions(scope, selected);
  // The limits of the filter count the conditions of the panel's sections too.
  const canAddRow = state.filters.conditions.length + countRows(drafts) < MAX_ISSUE_FILTER_CONDITIONS;
  const canAddGroup = countGroups(drafts) < MAX_ISSUE_FILTER_GROUPS;

  return (
    <>
      <div className="-m-4 flex min-h-0 flex-1 flex-col gap-12 overflow-y-auto p-4">
        {drafts.map((draft, index) => (
          <GroupEditor
            key={draft.id}
            draft={draft}
            name={`Group ${index + 1}`}
            nested={false}
            fields={state.fields}
            options={options}
            canAddRow={canAddRow}
            canAddGroup={canAddGroup}
            onChange={(next) => setDrafts((all) => all.map((other) => (other.id === draft.id ? next : other)))}
            onRemove={() => setDrafts((all) => all.filter((other) => other.id !== draft.id))}
          />
        ))}
        {drafts.length === 0 && <p className="m-0 text-body text-text-tertiary">No groups. Apply to remove them.</p>}
        <Button
          variant="text"
          icon={IconPlus}
          className="shrink-0 self-start"
          disabled={!canAddRow || !canAddGroup}
          onClick={() => setDrafts((all) => [...all, newDraft(first)])}
        >
          Add group
        </Button>
      </div>
      <div className="mt-16 flex shrink-0 justify-end gap-8">
        <Button variant="secondary" onClick={() => onOpenChange(false)}>
          Cancel
        </Button>
        <Button
          variant="primary"
          onClick={() => {
            state.setGroups(drafts.map(groupOf));
            onOpenChange(false);
          }}
        >
          Apply
        </Button>
      </div>
    </>
  );
}

/**
 * Filter groups (#706): brackets such as "A and (B or C)". A group has its own "match all / any" over its conditions
 * and one level of groups inside it, and stands beside the conditions of the panel's sections.
 */
export function FilterGroupsDialog({ open, ...props }: Props) {
  return (
    <Dialog.Root open={open} onOpenChange={props.onOpenChange} disablePointerDismissal>
      <Dialog.Portal>
        {/* `forceRender`: opened over a drawer or another dialog, it still dims what is under it. */}
        <Dialog.Backdrop forceRender className={scrimClass} />
        <Dialog.Popup
          aria-modal="true"
          className={cx(
            levelThree,
            modalMotion,
            'fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-var(--space-16))] w-640 max-w-[calc(100vw-var(--space-16))] -translate-1/2 flex-col rounded-12 p-16',
          )}
        >
          <Dialog.Title className="m-0 text-section text-text-primary">Filter groups</Dialog.Title>
          <Dialog.Description className="mt-8 mb-16 text-reading text-text-secondary">
            Each group counts as one condition beside the others of this page’s filters.
          </Dialog.Description>
          <Editor {...props} />
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

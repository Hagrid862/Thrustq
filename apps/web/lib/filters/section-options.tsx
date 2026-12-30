'use client';

import { IconCalendarOff, IconFlagOff, IconLinkOff, IconRefreshOff, IconTagOff, IconUser } from '@tabler/icons-react';
import {
  ISSUE_FILTER_AGE_VALUES,
  ISSUE_FILTER_CYCLE_KEYWORDS,
  ISSUE_FILTER_DUE_VALUES,
  ISSUE_FILTER_RELATION_VALUES,
  ISSUE_FILTER_SLA_VALUES,
  issuePrioritySchema,
  slaHoursOf,
} from '@thrustq/shared';
import { Avatar } from '../../components/avatar';
import { filterValueName } from '../../components/filter-bar';
import type { FilterSectionOption } from '../../components/filter-section';
import { Icon } from '../../components/icon';
import { LabelDot } from '../../components/label-chip';
import { PriorityIcon, priorityNames } from '../../components/priority-icon';
import { StatusIcon, statusNames } from '../../components/status-icon';
import { useQuery, WORKFLOW_STATUS_ORDER } from '../store';
import { useSyncIdentity } from '../sync/provider';
import {
  AGE_NAMES,
  CYCLE_KEYWORD_NAMES,
  DUE_DATE_NAMES,
  NO_ASSIGNEE_NAME,
  NO_CYCLE_NAME,
  NO_DUE_DATE_NAME,
  NO_ESTIMATE_NAME,
  NO_LABEL_NAME,
  NO_MILESTONE_NAME,
  NO_PARENT_NAME,
  NO_RELATION_NAME,
  NO_SLA_NAME,
  NOT_COMPLETED_NAME,
  RELATION_NAMES,
  SLA_STATE_NAMES,
  SUBSCRIBER_ME_NAME,
} from './chips';
import { type FilterField, isRange, NO_ASSIGNEE, NO_CYCLE, NO_DUE_DATE, NO_LABEL } from './model';
import { type FilterScope, selectScopeEstimateScales, useFilterOptions } from './options';

/** The values of a field that are selected: the sections list those this copy doesn't know too. */
export type Selected = { field: FilterField; value: string };

/** One option of a field, without whether it is checked. */
export type FieldOption = Omit<FilterSectionOption, 'checked'>;

const priorityOrder = issuePrioritySchema.options;
const SLA_PRIORITIES = priorityOrder.filter((priority) => priority !== 'none');

/**
 * What the panel and the groups dialog offer for each field: the "none" row first where the field has one (left out with
 * `withNone: false`, for the groups dialog, which says "is empty" with its operator), then the values of the local copy,
 * then the selected values this copy doesn't list (a label deleted since the link was made), so they can be unchecked.
 */
export function useFieldOptions(scope: FilterScope, selected: readonly Selected[]) {
  const userId = useSyncIdentity()?.userId;
  const options = useFilterOptions(scope, userId);

  const known = ({ field, value }: Selected) => {
    switch (field) {
      case 'status':
      case 'priority':
      case 'relation':
      case 'created':
      case 'updated':
      case 'completed':
      case 'subscriber':
      case 'sla':
        return true;
      // The texts the person typed are their own options.
      case 'content':
        return false;
      case 'due_date':
        return true;
      case 'assignee':
        return value === NO_ASSIGNEE || options.assignee.some((option) => option.value === value);
      case 'cycle':
        return (
          value === NO_CYCLE ||
          (ISSUE_FILTER_CYCLE_KEYWORDS as readonly string[]).includes(value) ||
          options.cycle.some((option) => option.value === value)
        );
      case 'label':
      case 'creator':
      case 'project':
      case 'team':
      case 'milestone':
      case 'parent':
      // A status deleted since, or a number no scale of the page offers any more.
      case 'team_status':
      case 'estimate':
        return value === 'none' || options[field].some((option) => option.value === value);
    }
  };
  const missing = selected.filter((item) => !isRange(item.value) && !known(item));
  const missingKey = `${JSON.stringify(scope)}:${userId}:${missing.map((m) => `${m.field}:${m.value}`).join(',')}`;
  const missingNames = useQuery(`filter-missing:${missingKey}`, (query) => {
    const scales = selectScopeEstimateScales(query, scope, userId);
    return missing.map(({ field, value }) => filterValueName(query, field, value, scales) ?? 'Unknown');
  });

  // Triage is offered where a queue is on, or while it is picked: nothing is in it otherwise (#708).
  const triage = useQuery('any-triage-queue', (query) => query.rows('team').some((team) => team.triage_enabled));
  const slaRules = useQuery('any-sla-rules', (query) =>
    query.rows('team').some((team) => SLA_PRIORITIES.some((priority) => slaHoursOf(team, priority) !== null)),
  );
  const listed = (field: FilterField): FieldOption[] => {
    switch (field) {
      case 'status':
        return WORKFLOW_STATUS_ORDER.filter(
          (status) => status !== 'triage' || triage || selected.some((item) => item.value === status),
        ).map((status) => ({
          value: status,
          label: statusNames[status],
          leading: <StatusIcon status={status} />,
        }));
      case 'priority':
        return priorityOrder.map((priority) => ({
          value: priority,
          label: priorityNames[priority],
          leading: <PriorityIcon priority={priority} />,
        }));
      case 'label':
        return options.label.map((label) => ({
          value: label.value,
          label: label.name,
          leading: <LabelDot color={label.color} />,
        }));
      case 'assignee':
        return options.assignee.map((person) => ({
          value: person.value,
          label: person.name,
          leading: <Avatar name={person.name} userId={person.value} size={16} />,
        }));
      case 'creator':
        return options.creator.map((person) => ({
          value: person.value,
          label: person.name,
          leading: <Avatar name={person.name} userId={person.value} size={16} />,
        }));
      case 'project':
      case 'team':
      case 'milestone':
      case 'parent':
        return options[field].map((option) => ({ value: option.value, label: option.name }));
      case 'cycle':
        return [
          ...ISSUE_FILTER_CYCLE_KEYWORDS.map((keyword) => ({ value: keyword, label: CYCLE_KEYWORD_NAMES[keyword] })),
          ...options.cycle.map((cycle) => ({ value: cycle.value, label: cycle.name })),
        ];
      case 'relation':
        return ISSUE_FILTER_RELATION_VALUES.map((value) => ({ value, label: RELATION_NAMES[value] }));
      case 'due_date':
        return ISSUE_FILTER_DUE_VALUES.map((value) => ({ value, label: DUE_DATE_NAMES[value] }));
      case 'created':
      case 'updated':
      case 'completed':
        return ISSUE_FILTER_AGE_VALUES.map((value) => ({ value, label: AGE_NAMES[value] }));
      case 'team_status':
        return options.team_status.map((status) => ({
          value: status.value,
          label: status.name,
          leading: <StatusIcon status={status.category} color={status.color} />,
        }));
      case 'estimate':
        return options.estimate.map((option) => ({ value: option.value, label: option.name }));
      case 'subscriber':
        return [{ value: 'me', label: SUBSCRIBER_ME_NAME }];
      case 'sla':
        return ISSUE_FILTER_SLA_VALUES.map((value) => ({ value, label: SLA_STATE_NAMES[value] }));
      case 'content':
        return [];
    }
  };

  const noneRow = (field: FilterField): FieldOption | undefined => {
    switch (field) {
      case 'assignee':
        return { value: NO_ASSIGNEE, label: NO_ASSIGNEE_NAME, leading: <Icon as={IconUser} /> };
      case 'label':
        return { value: NO_LABEL, label: NO_LABEL_NAME, leading: <Icon as={IconTagOff} /> };
      case 'cycle':
        return { value: NO_CYCLE, label: NO_CYCLE_NAME, leading: <Icon as={IconRefreshOff} /> };
      case 'due_date':
        return { value: NO_DUE_DATE, label: NO_DUE_DATE_NAME, leading: <Icon as={IconCalendarOff} /> };
      case 'milestone':
        return { value: 'none', label: NO_MILESTONE_NAME, leading: <Icon as={IconFlagOff} /> };
      case 'parent':
        return { value: 'none', label: NO_PARENT_NAME };
      case 'relation':
        return { value: 'none', label: NO_RELATION_NAME, leading: <Icon as={IconLinkOff} /> };
      case 'estimate':
        return { value: 'none', label: NO_ESTIMATE_NAME };
      case 'completed':
        return { value: 'none', label: NOT_COMPLETED_NAME };
      case 'sla':
        return { value: 'none', label: NO_SLA_NAME };
      default:
        return undefined;
    }
  };

  /** `withNone: false` keeps "No assignee", which is a value of its own, and leaves out the other "none" rows. */
  const optionsOf = (field: FilterField, { withNone = true } = {}): FieldOption[] => {
    const none = withNone || field === 'assignee' ? noneRow(field) : undefined;
    const extras = missing.flatMap((item, index) =>
      item.field === field ? [{ value: item.value, label: missingNames[index] ?? 'Unknown' }] : [],
    );
    return [...(none ? [none] : []), ...listed(field), ...extras];
  };

  /** Whether the page has a use for the field: a project, a team or a milestone to tell the issues apart by. */
  const isOffered = (field: FilterField) => {
    if (selected.some((item) => item.field === field)) return true;
    switch (field) {
      case 'project':
      case 'team':
        return options[field].length > 1;
      case 'milestone':
      case 'parent':
      case 'team_status':
      case 'estimate':
        return options[field].length > 0;
      // Only where a team has SLA rules: nothing has one otherwise.
      case 'sla':
        return slaRules;
      default:
        return true;
    }
  };

  return { optionsOf, isOffered };
}

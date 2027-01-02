import { ColorDot, cn, ListItem, Text } from '@lurtia/lurt-native';
import type { IssueSummary } from '@thrustq/shared';
import { View } from 'react-native';
import { formatDay, isOverdue, personName } from '../lib/format';
import { PRIORITY_NAMES, statusNameOf } from '../lib/issue-meta';
import { highlighted, type Range } from './highlighted';
import { PriorityIcon, StatusIcon } from './issue-icons';
import { useLabelColors } from './label-color';
import { PersonAvatar } from './person-avatar';

const OPEN = new Set(['triage', 'backlog', 'todo', 'in_progress', 'in_review']);

interface IssueRowProps {
  issue: IssueSummary;
  onPress?: () => void;
  /** Words found by a search, under the title. */
  snippet?: string;
  /** Where the searched words are in the title and in the snippet, to mark them. */
  titleRanges?: readonly Range[];
  snippetRanges?: readonly Range[];
  className?: string;
}

export function IssueRow({ issue, onPress, snippet, titleRanges, snippetRanges, className }: IssueRowProps) {
  const labelColors = useLabelColors();
  const overdue = issue.due_date !== null && OPEN.has(issue.status) && isOverdue(issue.due_date);
  const label = [
    issue.key,
    issue.title,
    statusNameOf(issue),
    issue.priority === 'none' ? null : `${PRIORITY_NAMES[issue.priority]} priority`,
    issue.assignee ? `assigned to ${personName(issue.assignee)}` : null,
    issue.due_date ? `${overdue ? 'overdue, ' : ''}due ${formatDay(issue.due_date)}` : null,
  ]
    .filter(Boolean)
    .join(', ');
  return (
    <ListItem
      aria-label={label}
      className={cn('rounded-lg', className)}
      chevron={false}
      onPress={onPress}
      testID={`issue-row-${issue.key}`}
      leading={
        <View className="flex-row items-center gap-2 self-start pt-0.5">
          <PriorityIcon priority={issue.priority} size={16} />
          <StatusIcon status={issue.status} />
        </View>
      }
      title={
        <Text size="lg" numberOfLines={2}>
          {highlighted(issue.title, titleRanges, 'lg')}
        </Text>
      }
      description={
        <View className="gap-0.5">
          <View className="flex-row flex-wrap items-center gap-x-2">
            <Text size="sm" tone="muted">
              {issue.key}
            </Text>
            {issue.due_date ? (
              <Text size="sm" tone={overdue ? 'danger' : 'muted'}>
                Due {formatDay(issue.due_date)}
              </Text>
            ) : null}
            {issue.labels.slice(0, 3).map((item) => (
              <View key={item.id} className="flex-row items-center gap-1">
                <ColorDot color={labelColors[item.color]} />
                <Text size="sm" tone="muted">
                  {item.name}
                </Text>
              </View>
            ))}
          </View>
          {snippet ? (
            <Text size="sm" tone="subtle" numberOfLines={2}>
              {highlighted(snippet, snippetRanges, 'sm')}
            </Text>
          ) : null}
        </View>
      }
      trailing={issue.assignee ? <PersonAvatar person={issue.assignee} size="xs" /> : undefined}
    />
  );
}

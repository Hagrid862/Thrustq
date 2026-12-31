import { List, ListItem, ListSection, Picker, Text, useColor, useToastManager } from '@lurtia/lurt-native';
import type { Issue, UpdateIssueBody } from '@thrustq/shared';
import { useRouter } from 'expo-router';
import { CalendarDays, Folder } from 'lucide-react-native';
import { type ComponentRef, useRef, useState } from 'react';
import { View } from 'react-native';
import { useMembers, useTeamStatuses, useUpdateIssue } from '../../api/queries';
import { useApi } from '../../auth/session-context';
import { formatDay, personName } from '../../lib/format';
import { PRIORITY_NAMES, statusBody, statusNameOf } from '../../lib/issue-meta';
import { PriorityIcon, StatusIcon } from '../../ui/issue-icons';
import { PersonAvatar } from '../../ui/person-avatar';
import { errorText } from '../../ui/states';
import { assigneeOptions, priorityOptions, statusOptions, UNASSIGNED } from './choices';

type Property = 'status' | 'priority' | 'assignee';

/** Status, priority and assignee change from here, with one press and a choice; the rest is on the edit screen. */
export function IssueProperties({ issue, routeKey }: { issue: Issue; routeKey: string }) {
  const router = useRouter();
  const toasts = useToastManager();
  const { canWrite, session } = useApi();
  const members = useMembers();
  const teamStatuses = useTeamStatuses();
  const update = useUpdateIssue(routeKey);
  const muted = useColor('text-muted');
  const [open, setOpen] = useState<Property | null>(null);
  // On a tablet a picker is a popover, which stands by the row it changes.
  const rows = {
    status: useRef<ComponentRef<typeof View>>(null),
    priority: useRef<ComponentRef<typeof View>>(null),
    assignee: useRef<ComponentRef<typeof View>>(null),
  };

  const change = (body: UpdateIssueBody, preview: Partial<Issue>) =>
    update.mutate(
      { id: issue.id, body, preview },
      { onError: (error) => toasts.add({ type: 'error', title: 'Not saved', description: errorText(error) }) },
    );
  const press = (property: Property) => (canWrite ? () => setOpen(property) : undefined);
  const picker = (property: Property) => ({
    anchor: rows[property],
    align: 'end' as const,
    open: open === property,
    onOpenChange: (next: boolean) => setOpen(next ? property : null),
  });

  const statuses = statusOptions(issue.project.team_id, teamStatuses.data ?? []);
  const assignees = assigneeOptions(members.data ?? [], session.user.id);

  return (
    <View>
      <List>
        <ListSection>
          <ListItem
            key="status"
            ref={rows.status}
            title="Status"
            leading={<StatusIcon status={issue.status} />}
            value={statusNameOf(issue)}
            onPress={press('status')}
            testID="property-status"
          />
          <ListItem
            key="priority"
            ref={rows.priority}
            title="Priority"
            leading={<PriorityIcon priority={issue.priority} />}
            value={PRIORITY_NAMES[issue.priority]}
            onPress={press('priority')}
            testID="property-priority"
          />
          <ListItem
            key="assignee"
            ref={rows.assignee}
            title="Assignee"
            leading={
              issue.assignee ? (
                <PersonAvatar person={issue.assignee} size="xs" />
              ) : (
                <View className="size-5 rounded-control border border-dashed border-line-input" />
              )
            }
            value={personName(issue.assignee)}
            onPress={press('assignee')}
            testID="property-assignee"
          />
          {issue.due_date ? (
            <ListItem
              key="due"
              title="Due date"
              leading={<CalendarDays size={18} color={muted} />}
              value={
                <Text size="md" tone="muted">
                  {formatDay(issue.due_date)}
                </Text>
              }
            />
          ) : null}
          <ListItem
            key="project"
            title="Project"
            leading={<Folder size={18} color={muted} />}
            value={issue.project.name}
            onPress={() => router.push(`/projects/${issue.project.id}`)}
          />
        </ListSection>
      </List>

      <Picker
        label="Status"
        options={statuses}
        searchable={false}
        value={issue.status_id ?? issue.status}
        {...picker('status')}
        onValueChange={(choice) => {
          const body = statusBody(choice);
          const chosen = teamStatuses.data?.find((item) => item.id === choice);
          change(body, {
            status: 'status' in body ? body.status : (chosen?.category ?? issue.status),
            status_id: chosen?.id ?? null,
            status_name: chosen?.name ?? null,
          });
        }}
      />
      <Picker
        label="Priority"
        options={priorityOptions()}
        searchable={false}
        value={issue.priority}
        {...picker('priority')}
        onValueChange={(choice) => {
          const priority = choice as Issue['priority'];
          change({ priority }, { priority });
        }}
      />
      <Picker
        label="Assignee"
        options={assignees}
        value={issue.assignee?.id ?? UNASSIGNED}
        loading={members.isPending}
        {...picker('assignee')}
        onValueChange={(choice) => {
          const id = choice === UNASSIGNED ? null : choice;
          const member = members.data?.find((item) => item.user_id === id);
          change({ assignee_id: id }, { assignee: id ? { id, name: member?.name ?? null } : null });
        }}
      />
    </View>
  );
}

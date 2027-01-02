import {
  Alert,
  AlertDialog,
  AlertDialogContent,
  Button,
  DatePicker,
  KeyboardAwareScrollView,
  MarkdownEditor,
  Select,
  TextField,
  useColor,
  useToastManager,
} from '@lurtia/lurt-native';
import type { Issue } from '@thrustq/shared';
import { useNavigation, usePreventRemove, useRouter } from 'expo-router';
import { Folder } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Keyboard, View } from 'react-native';
import Animated, { FadeIn, FadeOut, LinearTransition } from 'react-native-reanimated';
import { ApiError } from '../../api/client';
import { useCreateIssue, useMembers, useProjects, useTeamStatuses, useUpdateIssue } from '../../api/queries';
import { useApi } from '../../auth/session-context';
import { parseDay, toDay } from '../../lib/format';
import { newRequestKey } from '../../lib/ids';
import { IssueMarkdown } from '../../ui/markdown';
import { Screen } from '../../ui/screen';
import { errorText } from '../../ui/states';
import { assigneeOptions, priorityOptions, statusOptions } from './choices';
import { createBody, type Draft, draftOf, emptyDraft, updateBody } from './draft';

interface IssueFormProps {
  /** The issue being edited; without one the form creates. */
  issue?: Issue;
  /** The project a new issue starts in. */
  project?: string;
  /** Loads the issue again, after someone else changed its description. */
  onReload?: () => void;
}

export function IssueForm({ issue, project, onReload }: IssueFormProps) {
  const router = useRouter();
  const toasts = useToastManager();
  const { session } = useApi();
  const projects = useProjects();
  const members = useMembers();
  const teamStatuses = useTeamStatuses();
  const create = useCreateIssue();
  const update = useUpdateIssue(issue?.key ?? 'new');
  const muted = useColor('text-muted');

  // As the form opened: what an edit is compared with, and the description version it is written against.
  const [before] = useState(() => ({
    draft: issue ? draftOf(issue) : emptyDraft(project ?? null),
    version: issue?.description_version ?? 0,
  }));
  const [draft, setDraft] = useState<Draft>(before.draft);
  const [missingTitle, setMissingTitle] = useState(false);
  const [conflict, setConflict] = useState<string | null>(null);
  const requestKey = useRef<{ input: string; key: string } | null>(null);
  const set = <K extends keyof Draft>(field: K, value: Draft[K]) =>
    setDraft((current) => ({ ...current, [field]: value }));

  const open = projects.data?.filter((item) => !item.archived) ?? [];
  // A new issue starts in the first project, so it can be made with a title alone.
  const projectId = draft.project ?? open[0]?.id ?? null;
  const teamId = issue?.project.team_id ?? open.find((item) => item.id === projectId)?.team_id ?? '';
  const statuses = statusOptions(teamId, teamStatuses.data ?? []);
  // The category `todo` of a team with statuses of its own stands for the first of them.
  const statusValue =
    statuses.find((option) => option.value === draft.status)?.value ??
    teamStatuses.data?.find((item) => item.team_id === teamId && item.category === draft.status)?.id ??
    draft.status;
  const saving = create.isPending || update.isPending;

  // Leaving an edit with changes asks first: the button in the app bar, the swipe and Android's back alike.
  const navigation = useNavigation();
  const [saved, setSaved] = useState(false);
  const dirty = Boolean(issue) && updateBody(before.draft, draft, before.version) !== null;
  const [leaving, setLeaving] = useState<Parameters<typeof navigation.dispatch>[0] | null>(null);
  const [discarding, setDiscarding] = useState(false);
  usePreventRemove(dirty && !saved && !discarding, ({ data }) => {
    Keyboard.dismiss();
    setLeaving(data.action);
  });
  // Only now that nothing holds the screen back can it go.
  useEffect(() => {
    if (!saved) return;
    if (router.canGoBack()) router.back();
    else router.replace('/');
  }, [saved, router]);
  useEffect(() => {
    if (discarding && leaving) navigation.dispatch(leaving);
  }, [discarding, leaving, navigation]);

  const save = async () => {
    if (!draft.title.trim()) return setMissingTitle(true);
    setConflict(null);
    try {
      if (issue) {
        const body = updateBody(before.draft, draft, before.version);
        if (body) await update.mutateAsync({ id: issue.id, body });
        toasts.add({ type: 'success', title: `${issue.key} saved` });
        setSaved(true);
      } else {
        if (!projectId) return toasts.add({ type: 'error', title: 'Choose a project' });
        const body = createBody({ ...draft, status: statusValue }, projectId);
        const input = JSON.stringify(body);
        if (requestKey.current?.input !== input) requestKey.current = { input, key: newRequestKey() };
        const created = await create.mutateAsync({ body, requestKey: requestKey.current.key });
        toasts.add({ type: 'success', title: `${created.key} created` });
        router.replace(`/issues/${created.key}`);
      }
    } catch (error) {
      if (issue && error instanceof ApiError && error.status === 409) setConflict(error.message);
      else toasts.add({ type: 'error', title: 'Not saved', description: errorText(error) });
    }
  };

  return (
    <Screen
      back
      title={issue ? `Edit ${issue.key}` : 'New issue'}
      actions={
        <Button size="sm" loading={saving} onPress={save} testID="save-issue">
          {issue ? 'Save' : 'Create'}
        </Button>
      }
    >
      {/* The app bar already keeps clear of the status bar, so no top inset here. */}
      <KeyboardAwareScrollView
        className="flex-1"
        edges={['bottom', 'left', 'right']}
        contentContainerClassName="gap-4 p-4"
      >
        {conflict ? (
          <Alert
            appear
            tone="warning"
            title="Not saved"
            message={conflict}
            action={
              onReload ? (
                <Button size="sm" variant="secondary" onPress={onReload}>
                  Load the latest
                </Button>
              ) : undefined
            }
          />
        ) : null}
        <TextField
          label="Title"
          value={draft.title}
          onValueChange={(value) => {
            set('title', value);
            if (value.trim()) setMissingTitle(false);
          }}
          error={missingTitle ? 'Give the issue a title.' : undefined}
          maxLength={255}
          autoFocus={!issue}
          returnKeyType="done"
        />
        <MarkdownEditor
          label="Description"
          value={draft.description}
          onValueChange={(value) => set('description', value)}
          renderPreview={(value) => <IssueMarkdown>{value}</IssueMarkdown>}
          minRows={6}
          maxRows={14}
          placeholder="What should be done?"
        />
        <Select
          label="Project"
          searchable
          disabled={Boolean(issue)}
          helper={issue ? 'An issue is moved to another project in the web app.' : undefined}
          options={(issue ? [issue.project] : open).map((item) => ({
            value: item.id,
            label: item.name,
            leading: <Folder size={16} color={muted} />,
          }))}
          value={projectId}
          onValueChange={(value) => set('project', value)}
          loading={projects.isPending}
        />
        <Animated.View layout={LinearTransition.duration(180)} className="gap-4">
          <Select
            label="Status"
            options={statuses}
            value={statusValue}
            onValueChange={(value) => value && set('status', value)}
          />
          <Select
            label="Priority"
            options={priorityOptions()}
            value={draft.priority}
            onValueChange={(value) => value && set('priority', value as Draft['priority'])}
          />
          <Select
            label="Assignee"
            searchable
            options={assigneeOptions(members.data ?? [], session.user.id)}
            value={draft.assignee}
            onValueChange={(value) => value && set('assignee', value)}
            loading={members.isPending}
          />
          <DatePicker
            label="Due date"
            placeholder="No due date"
            value={draft.dueDate ? parseDay(draft.dueDate) : null}
            onValueChange={(value) => set('dueDate', value ? toDay(value) : null)}
            weekStartsOn={1}
          />
          {draft.dueDate ? (
            <Animated.View entering={FadeIn.duration(180)} exiting={FadeOut.duration(80)}>
              <Button variant="ghost" onPress={() => set('dueDate', null)}>
                Remove due date
              </Button>
            </Animated.View>
          ) : (
            <View />
          )}
        </Animated.View>
      </KeyboardAwareScrollView>
      <AlertDialog open={leaving !== null && !discarding} onOpenChange={(open) => !open && setLeaving(null)}>
        <AlertDialogContent
          tone="danger"
          title="Discard changes?"
          description="What you changed in this issue is not saved."
          cancelLabel="Keep editing"
          confirmLabel="Discard"
          onConfirm={() => {
            // The dialog closes by itself after this, so the action is kept.
            setDiscarding(true);
            return false;
          }}
        />
      </AlertDialog>
    </Screen>
  );
}

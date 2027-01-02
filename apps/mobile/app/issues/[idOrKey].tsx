import {
  ChatComposer,
  ColorDot,
  Heading,
  IconButton,
  KeyboardAvoidingContainer,
  List,
  ListItem,
  ListSection,
  PullToRefresh,
  Text,
  useToastManager,
} from '@lurtia/lurt-native';
import type { IssueRelationSide } from '@thrustq/shared';
import * as Clipboard from 'expo-clipboard';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Copy, Pencil } from 'lucide-react-native';
import { type ComponentRef, useRef } from 'react';
import { Keyboard, ScrollView, View } from 'react-native';
import { useAddComment, useIssue } from '../../src/api/queries';
import { useApi } from '../../src/auth/session-context';
import { Comments } from '../../src/features/issue/comments';
import { IssueProperties } from '../../src/features/issue/properties';
import { formatAgo, personName } from '../../src/lib/format';
import { newRequestKey } from '../../src/lib/ids';
import { StatusIcon } from '../../src/ui/issue-icons';
import { useLabelColors } from '../../src/ui/label-color';
import { IssueMarkdown } from '../../src/ui/markdown';
import { Appear, Screen } from '../../src/ui/screen';
import { ErrorState, errorText, LoadingRows } from '../../src/ui/states';

const RELATION_NAMES: Record<IssueRelationSide, string> = {
  blocks: 'Blocks',
  blocked_by: 'Blocked by',
  related: 'Related to',
  duplicate_of: 'Duplicate of',
  duplicated_by: 'Duplicated by',
};

export default function IssueScreen() {
  const { idOrKey } = useLocalSearchParams<{ idOrKey: string }>();
  const router = useRouter();
  const toasts = useToastManager();
  const { canWrite } = useApi();
  const issue = useIssue(idOrKey);
  const addComment = useAddComment(idOrKey);
  const labelColors = useLabelColors();
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  // One key per message: sending the same text again after a lost answer does not post it twice.
  const pending = useRef<{ body: string; requestKey: string } | null>(null);
  // Set after a comment is sent, until it is laid out: then the list moves down to it.
  const follow = useRef(false);
  const data = issue.data;

  const send = async (text: string) => {
    const body = text.trim();
    if (pending.current?.body !== body) pending.current = { body, requestKey: newRequestKey() };
    try {
      await addComment.mutateAsync(pending.current);
      pending.current = null;
      follow.current = true;
    } catch (error) {
      toasts.add({ type: 'error', title: 'Comment not sent', description: errorText(error) });
      throw error;
    }
  };

  const copy = async () => {
    await Clipboard.setStringAsync(data?.key ?? idOrKey);
    toasts.add({ id: 'copied', type: 'success', title: `${data?.key ?? idOrKey} copied` });
  };

  return (
    <Screen
      back
      title={data?.key ?? idOrKey}
      actions={
        data ? (
          <>
            <IconButton aria-label="Copy key" variant="ghost" onPress={copy}>
              <Copy />
            </IconButton>
            {canWrite ? (
              <IconButton
                aria-label="Edit issue"
                variant="ghost"
                onPress={() => {
                  // Without this the comment box takes the keyboard back on return.
                  Keyboard.dismiss();
                  router.push({ pathname: '/compose', params: { edit: data.key } });
                }}
              >
                <Pencil />
              </IconButton>
            ) : null}
          </>
        ) : null
      }
    >
      {issue.isPending ? (
        <LoadingRows rows={5} />
      ) : !data ? (
        <ErrorState error={issue.error} onRetry={() => issue.refetch()} />
      ) : (
        <Appear className="flex-1">
          <KeyboardAvoidingContainer
            footer={
              canWrite ? (
                <View className="px-3 pb-2">
                  <ChatComposer
                    aria-label="Comment"
                    placeholder="Leave a comment"
                    sendLabel="Send comment"
                    attachable={false}
                    onSend={({ text }) => send(text)}
                  />
                </View>
              ) : (
                <Text size="sm" tone="muted" className="p-4 text-center">
                  Your token can only read, so you cannot comment.
                </Text>
              )
            }
          >
            <PullToRefresh onRefresh={() => issue.refetch()}>
              <ScrollView
                ref={scroll}
                keyboardDismissMode="interactive"
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={{ padding: 16, gap: 20 }}
                onContentSizeChange={() => {
                  if (!follow.current) return;
                  follow.current = false;
                  scroll.current?.scrollToEnd({ animated: true });
                }}
              >
                <View className="gap-1">
                  <Heading level="h3">{data.title}</Heading>
                  <Text size="sm" tone="subtle">
                    Created by {personName(data.creator)}, updated {formatAgo(data.updated_at)}
                    {data.archived_at ? ' · archived' : ''}
                  </Text>
                </View>

                {data.labels.length ? (
                  <View className="flex-row flex-wrap gap-2">
                    {data.labels.map((label) => (
                      <View
                        key={label.id}
                        className="flex-row items-center gap-1.5 rounded-control bg-surface px-2.5 py-1"
                      >
                        <ColorDot color={labelColors[label.color]} />
                        <Text size="sm">{label.name}</Text>
                      </View>
                    ))}
                  </View>
                ) : null}

                <IssueProperties issue={data} routeKey={idOrKey} />

                {data.description.trim() ? (
                  <IssueMarkdown>{data.description}</IssueMarkdown>
                ) : (
                  <Text size="md" tone="subtle">
                    No description.
                  </Text>
                )}

                {data.sub_issues.length ? (
                  <List>
                    <ListSection title="Sub-issues">
                      {data.sub_issues.map((child) => (
                        <ListItem
                          key={child.id}
                          title={child.title}
                          description={child.key}
                          leading={<StatusIcon status={child.status} />}
                          onPress={() => router.push(`/issues/${child.key}`)}
                        />
                      ))}
                    </ListSection>
                  </List>
                ) : null}

                {data.relations.length || data.parent ? (
                  <List>
                    <ListSection title="Related">
                      {data.parent ? (
                        <ListItem
                          key="parent"
                          title={data.parent.key}
                          description="Parent issue"
                          onPress={() => router.push(`/issues/${data.parent?.key}`)}
                        />
                      ) : null}
                      {data.relations.map((relation) => (
                        <ListItem
                          key={relation.id}
                          title={relation.issue.title}
                          description={`${RELATION_NAMES[relation.type]} ${relation.issue.key}`}
                          leading={<StatusIcon status={relation.issue.status} />}
                          onPress={() => router.push(`/issues/${relation.issue.key}`)}
                        />
                      ))}
                    </ListSection>
                  </List>
                ) : null}

                <Comments issueKey={idOrKey} />
              </ScrollView>
            </PullToRefresh>
          </KeyboardAvoidingContainer>
        </Appear>
      )}
    </Screen>
  );
}

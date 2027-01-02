import { Button, Skeleton, Text } from '@lurtia/lurt-native';
import type { Comment } from '@thrustq/shared';
import { View } from 'react-native';
import Animated, { FadeIn, FadeInDown, FadeOut, LinearTransition } from 'react-native-reanimated';
import { useComments } from '../../api/queries';
import { formatAgo, personName } from '../../lib/format';
import { IssueMarkdown } from '../../ui/markdown';
import { PersonAvatar } from '../../ui/person-avatar';
import { ErrorState } from '../../ui/states';

function CommentCard({ comment, reply }: { comment: Comment; reply: boolean }) {
  // From GitHub, by someone who is no member: the member it is recorded under did not write it.
  const writer = comment.external_author ? { id: comment.id, name: comment.external_author } : comment.author;
  return (
    <Animated.View
      entering={FadeInDown.duration(240)}
      exiting={FadeOut.duration(80)}
      layout={LinearTransition.duration(180)}
      className={reply ? 'ms-6 gap-2 rounded-lg bg-surface p-3' : 'gap-2 rounded-lg bg-surface p-3'}
    >
      <View className="flex-row items-center gap-2">
        <PersonAvatar person={writer} size="xs" />
        <Text size="md" weight="semibold">
          {personName(writer)}
        </Text>
        <Text size="sm" tone="subtle">
          {comment.external_author ? 'via GitHub · ' : ''}
          {formatAgo(comment.created_at)}
          {comment.edited_at ? ' · edited' : ''}
          {comment.resolved_at ? ' · resolved' : ''}
        </Text>
      </View>
      <IssueMarkdown>{comment.body}</IssueMarkdown>
    </Animated.View>
  );
}

/** The replies of a thread follow the comment they answer; a reply whose comment is on another page stays in place. */
export function inThreads(comments: readonly Comment[]): { comment: Comment; reply: boolean }[] {
  const present = new Set(comments.map((comment) => comment.id));
  const isReply = (comment: Comment) => comment.parent_id !== null && present.has(comment.parent_id);
  return comments
    .filter((comment) => !isReply(comment))
    .flatMap((comment) => [
      { comment, reply: false },
      ...comments.filter((other) => other.parent_id === comment.id).map((other) => ({ comment: other, reply: true })),
    ]);
}

export function Comments({ issueKey }: { issueKey: string }) {
  const comments = useComments(issueKey);
  const all = comments.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <View className="gap-2">
      <Text size="sm" weight="semibold" tone="muted" role="heading">
        Comments
      </Text>
      {comments.isPending ? (
        <View className="gap-2 rounded-lg bg-surface p-3">
          <Skeleton shape="text" className="w-1/3" />
          <Skeleton shape="text" />
        </View>
      ) : comments.isError && !comments.data ? (
        <ErrorState error={comments.error} onRetry={() => comments.refetch()} />
      ) : all.length === 0 ? (
        <Animated.View entering={FadeIn.duration(180)}>
          <Text size="md" tone="subtle">
            No comments yet.
          </Text>
        </Animated.View>
      ) : (
        inThreads(all).map(({ comment, reply }) => <CommentCard key={comment.id} comment={comment} reply={reply} />)
      )}
      {comments.hasNextPage ? (
        <Button variant="secondary" loading={comments.isFetchingNextPage} onPress={() => comments.fetchNextPage()}>
          Show more comments
        </Button>
      ) : null}
    </View>
  );
}

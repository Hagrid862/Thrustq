import {
  EmptyState,
  FloatingActionButton,
  PullToRefresh,
  Spinner,
  Text,
  useColor,
  VirtualList,
} from '@lurtia/lurt-native';
import { useRouter } from 'expo-router';
import { CircleCheckBig, Plus } from 'lucide-react-native';
import { type ReactNode, useMemo } from 'react';
import { View } from 'react-native';
import { type IssueListFilter, useIssues } from '../api/queries';
import { useApi } from '../auth/session-context';
import { groupByStatus, type IssueRow as Row } from '../lib/group-issues';
import { IssueRow } from './issue-row';
import { Appear } from './screen';
import { ErrorState, LoadingRows } from './states';

interface IssueListProps {
  filter: IssueListFilter;
  emptyTitle: string;
  emptyDescription: string;
  /** Stays above the rows, such as a filter. */
  header?: ReactNode;
  /** Where "New issue" creates it. */
  create?: { project?: string; team?: string };
  /** Keep the button clear of the home indicator, on a screen without the tab bar. */
  safeBottom?: boolean;
}

/** The issues of a filter, grouped by status, loading further pages as the end comes near. */
export function IssueList({
  filter,
  emptyTitle,
  emptyDescription,
  header,
  create,
  safeBottom = false,
}: IssueListProps) {
  const router = useRouter();
  const { canWrite } = useApi();
  const issues = useIssues(filter);
  const muted = useColor('text-muted');
  const rows = useMemo(() => groupByStatus(issues.data?.pages.flatMap((page) => page.items) ?? []), [issues.data]);

  let body: ReactNode;
  if (issues.isPending) body = <LoadingRows />;
  else if (issues.isError && !issues.data) body = <ErrorState error={issues.error} onRetry={() => issues.refetch()} />;
  else {
    body = (
      <Appear className="flex-1">
        <PullToRefresh onRefresh={() => issues.refetch()}>
          <VirtualList<Row>
            className="flex-1"
            aria-label="Issues"
            items={rows}
            getKey={(row) => row.key}
            estimateSize={64}
            onAction={(row) => {
              if (row.type === 'issue') router.push(`/issues/${row.issue.key}`);
            }}
            renderItem={(row, props) =>
              row.type === 'header' ? (
                <View className="flex-row items-center gap-2 px-2 pb-1 pt-3" role="heading">
                  <Text size="sm" weight="semibold" tone="muted">
                    {row.title}
                  </Text>
                  <Text size="sm" tone="subtle">
                    {row.count}
                    {issues.hasNextPage ? '+' : ''}
                  </Text>
                </View>
              ) : (
                <IssueRow issue={row.issue} onPress={props.onPress} />
              )
            }
            empty={
              <EmptyState
                title={emptyTitle}
                description={emptyDescription}
                icon={<CircleCheckBig size={24} color={muted} />}
              />
            }
            onEndReached={() => {
              if (issues.hasNextPage && !issues.isFetchingNextPage) issues.fetchNextPage();
            }}
            onEndReachedThreshold={0.6}
            ListFooterComponent={
              issues.isFetchingNextPage ? (
                <View className="items-center p-4">
                  <Spinner />
                </View>
              ) : undefined
            }
            contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 96 }}
          />
        </PullToRefresh>
      </Appear>
    );
  }

  return (
    <View className="flex-1">
      {header ? <View className="px-3 pb-2">{header}</View> : null}
      {body}
      {canWrite && create ? (
        <FloatingActionButton
          aria-label="New issue"
          icon={<Plus size={24} />}
          safeArea={safeBottom}
          onPress={() => router.push({ pathname: '/compose', params: create })}
        />
      ) : null}
    </View>
  );
}

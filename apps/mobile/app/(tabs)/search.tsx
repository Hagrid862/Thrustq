import { EmptyState, SearchInput, Spinner, useColor, VirtualList } from '@lurtia/lurt-native';
import type { SearchHit } from '@thrustq/shared';
import { useRouter } from 'expo-router';
import { Search as SearchIcon } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';
import { useSearch } from '../../src/api/queries';
import { useDebounced } from '../../src/lib/use-debounced';
import { IssueRow } from '../../src/ui/issue-row';
import { Screen } from '../../src/ui/screen';
import { ErrorState } from '../../src/ui/states';

export default function Search() {
  const router = useRouter();
  const [text, setText] = useState('');
  const query = useDebounced(text.trim(), 300);
  const results = useSearch(query);
  const hits = query ? (results.data ?? []) : [];
  const muted = useColor('text-muted');

  return (
    <Screen title="Search">
      <View className="px-3 pb-2">
        <SearchInput
          aria-label="Search issues"
          placeholder="Words, WEB-42 or status:done"
          value={text}
          onValueChange={setText}
          autoCapitalize="none"
          autoCorrect={false}
          loading={results.isFetching}
        />
      </View>
      {results.isError && query ? (
        <ErrorState error={results.error} onRetry={() => results.refetch()} />
      ) : (
        <VirtualList<SearchHit>
          className="flex-1"
          aria-label="Results"
          items={hits}
          getKey={(hit) => hit.issue.id}
          estimateSize={72}
          keyboardDismissMode="on-drag"
          contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 32 }}
          onAction={(hit) => router.push(`/issues/${hit.issue.key}`)}
          renderItem={(hit, props) => (
            <IssueRow
              issue={hit.issue}
              snippet={hit.match?.snippet}
              titleRanges={hit.title_ranges}
              snippetRanges={hit.match?.ranges}
              onPress={props.onPress}
            />
          )}
          empty={
            query && results.isPending ? (
              <View className="items-center p-6">
                <Spinner />
              </View>
            ) : (
              <EmptyState
                swapKey={query ? 'none' : 'start'}
                type={query ? 'no-results' : 'no-data'}
                // Without one `no-data` draws a folder.
                icon={query ? undefined : <SearchIcon size={24} color={muted} />}
                title={query ? 'No issues found' : 'Search issues'}
                description={
                  query
                    ? 'Try other words.'
                    : 'Find an issue by its title, description, comment or key. Narrow with status:, assignee:, label: and project:.'
                }
              />
            )
          }
        />
      )}
    </Screen>
  );
}

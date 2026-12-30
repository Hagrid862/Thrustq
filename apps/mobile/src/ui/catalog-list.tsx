import { EmptyState, List, ListItem, ListSection, PullToRefresh } from '@lurtia/lurt-native';
import type { ReactElement, ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import { Appear } from './screen';
import { ErrorState, LoadingRows } from './states';

export interface CatalogRow {
  key: string;
  title: string;
  description?: string;
  value?: string;
  leading: ReactElement;
  onPress: () => void;
}

export interface CatalogSection {
  title?: string;
  rows: CatalogRow[];
}

interface CatalogListProps {
  query: { isPending: boolean; isError: boolean; error: unknown; refetch: () => Promise<unknown> };
  sections: CatalogSection[];
  emptyTitle: string;
  emptyDescription: string;
  children?: ReactNode;
}

/** Projects or teams: rows in sections, as in the settings of a phone. */
export function CatalogList({ query, sections, emptyTitle, emptyDescription, children }: CatalogListProps) {
  if (query.isPending) return <LoadingRows />;
  if (query.isError && !sections.some((section) => section.rows.length)) {
    return <ErrorState error={query.error} onRetry={query.refetch} />;
  }
  const filled = sections.filter((section) => section.rows.length);
  return (
    <Appear className="flex-1">
      <PullToRefresh onRefresh={query.refetch}>
        <ScrollView className="flex-1" contentContainerStyle={{ padding: 12, gap: 16, paddingBottom: 32 }}>
          {children}
          {filled.length ? (
            <List>
              {filled.map((section) => (
                <ListSection key={section.title ?? 'all'} title={section.title}>
                  {section.rows.map(({ key, leading, ...row }) => (
                    <ListItem key={key} {...row} leading={<View>{leading}</View>} />
                  ))}
                </ListSection>
              ))}
            </List>
          ) : (
            <EmptyState title={emptyTitle} description={emptyDescription} />
          )}
        </ScrollView>
      </PullToRefresh>
    </Appear>
  );
}

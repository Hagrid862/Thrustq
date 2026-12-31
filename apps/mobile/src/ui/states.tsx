import { Button, EmptyState, Skeleton } from '@lurtia/lurt-native';
import { View } from 'react-native';
import { ApiError } from '../api/client';

export const errorText = (error: unknown): string =>
  error instanceof ApiError ? error.message : 'Something went wrong.';

/** The outline of a list that is on its way. */
export function LoadingRows({ rows = 7 }: { rows?: number }) {
  return (
    <View className="gap-5 p-4" aria-label="Loading" role="progressbar">
      {Array.from({ length: rows }, (_, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the rows are all alike and never move.
        <View key={index} className="flex-row items-center gap-3">
          <Skeleton shape="circle" />
          <View className="flex-1 gap-2">
            <Skeleton shape="text" className="w-4/5" />
            <Skeleton shape="text" className="w-2/5" />
          </View>
        </View>
      ))}
    </View>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <EmptyState
      type="error"
      title="That did not work"
      description={errorText(error)}
      action={
        <Button variant="secondary" onPress={onRetry}>
          Try again
        </Button>
      }
    />
  );
}

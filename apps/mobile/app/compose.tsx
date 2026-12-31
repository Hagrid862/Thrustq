import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { useIssue } from '../src/api/queries';
import { IssueForm } from '../src/features/issue/issue-form';
import { Screen } from '../src/ui/screen';
import { ErrorState, LoadingRows } from '../src/ui/states';

function EditIssue({ idOrKey }: { idOrKey: string }) {
  const issue = useIssue(idOrKey);
  // Changing it starts the form again from what the server has now.
  const [round, setRound] = useState(0);
  // Fresh from the server first: the form keeps what it started with.
  if (issue.isPending || (issue.isFetching && !issue.isFetchedAfterMount)) {
    return (
      <Screen back title="Edit issue">
        <LoadingRows rows={4} />
      </Screen>
    );
  }
  if (!issue.data) {
    return (
      <Screen back title="Edit issue">
        <ErrorState error={issue.error} onRetry={() => issue.refetch()} />
      </Screen>
    );
  }
  return (
    <IssueForm
      key={round}
      issue={issue.data}
      onReload={async () => {
        await issue.refetch();
        setRound((value) => value + 1);
      }}
    />
  );
}

export default function Compose() {
  const { edit, project } = useLocalSearchParams<{ edit?: string; project?: string }>();
  return edit ? <EditIssue idOrKey={edit} /> : <IssueForm project={project} />;
}

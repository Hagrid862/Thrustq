import { Segment, SegmentedControl } from '@lurtia/lurt-native';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { useProjects } from '../../src/api/queries';
import { OPEN_STATUSES } from '../../src/lib/issue-meta';
import { IssueList } from '../../src/ui/issue-list';
import { Screen } from '../../src/ui/screen';

export default function Project() {
  const { projectId } = useLocalSearchParams<{ projectId: string }>();
  const project = useProjects().data?.find((item) => item.id === projectId);
  const [view, setView] = useState('open');
  return (
    <Screen back title={project?.name ?? 'Project'} subtitle={project?.prefix}>
      <IssueList
        safeBottom
        filter={{ project_id: projectId, status: view === 'open' ? OPEN_STATUSES : undefined }}
        emptyTitle={view === 'open' ? 'No open issues' : 'No issues'}
        emptyDescription="Nothing to do in this project."
        create={project?.archived ? undefined : { project: projectId }}
        header={
          <SegmentedControl fullWidth aria-label="Which issues" value={view} onValueChange={setView}>
            <Segment value="open">Open</Segment>
            <Segment value="all">All</Segment>
          </SegmentedControl>
        }
      />
    </Screen>
  );
}

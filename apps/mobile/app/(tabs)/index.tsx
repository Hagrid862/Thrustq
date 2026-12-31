import { IconButton, Segment, SegmentedControl } from '@lurtia/lurt-native';
import { useRouter } from 'expo-router';
import { Settings } from 'lucide-react-native';
import { useState } from 'react';
import { useSession } from '../../src/auth/session-context';
import { CLOSED_STATUSES, OPEN_STATUSES } from '../../src/lib/issue-meta';
import { IssueList } from '../../src/ui/issue-list';
import { Screen } from '../../src/ui/screen';

const VIEWS = {
  open: { label: 'Open', status: OPEN_STATUSES, empty: 'Nothing is waiting for you' },
  closed: { label: 'Closed', status: CLOSED_STATUSES, empty: 'Nothing closed yet' },
  all: { label: 'All', status: undefined, empty: 'No issues are assigned to you' },
} as const;

type View = keyof typeof VIEWS;

export default function MyIssues() {
  const router = useRouter();
  const { session } = useSession();
  const [view, setView] = useState<View>('open');
  return (
    <Screen
      title="My issues"
      subtitle={session?.workspace.name}
      actions={
        <IconButton aria-label="Settings" variant="ghost" onPress={() => router.push('/settings')}>
          <Settings />
        </IconButton>
      }
    >
      <IssueList
        filter={{ assignee_id: 'me', status: VIEWS[view].status }}
        emptyTitle={VIEWS[view].empty}
        emptyDescription="Issues assigned to you show up here."
        create={{}}
        header={
          <SegmentedControl
            fullWidth
            aria-label="Which issues"
            value={view}
            onValueChange={(next) => setView(next as View)}
          >
            {Object.entries(VIEWS).map(([value, item]) => (
              <Segment key={value} value={value}>
                {item.label}
              </Segment>
            ))}
          </SegmentedControl>
        }
      />
    </Screen>
  );
}

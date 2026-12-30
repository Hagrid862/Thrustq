import { List, ListItem, ListSection, Segment, SegmentedControl, useColor } from '@lurtia/lurt-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Folder } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';
import Animated, { FadeIn, FadeOut, LinearTransition } from 'react-native-reanimated';
import { useProjects, useTeams } from '../../src/api/queries';
import { OPEN_STATUSES } from '../../src/lib/issue-meta';
import { IssueList } from '../../src/ui/issue-list';
import { Appear, Screen } from '../../src/ui/screen';
import { LoadingRows } from '../../src/ui/states';

export default function Team() {
  const { teamId } = useLocalSearchParams<{ teamId: string }>();
  const router = useRouter();
  const team = useTeams().data?.find((item) => item.id === teamId);
  const projects = useProjects();
  const muted = useColor('text-muted');
  const [view, setView] = useState('issues');
  const own = projects.data?.filter((project) => project.team_id === teamId && !project.archived) ?? [];

  const tabs = (
    <SegmentedControl fullWidth aria-label="Show" value={view} onValueChange={setView}>
      <Segment value="issues">Open issues</Segment>
      <Segment value="projects">Projects</Segment>
    </SegmentedControl>
  );

  return (
    <Screen back title={team?.name ?? 'Team'}>
      {view === 'issues' ? (
        <Animated.View key="issues" className="flex-1" entering={FadeIn.duration(180)} exiting={FadeOut.duration(80)}>
          <IssueList
            safeBottom
            filter={{ team_id: teamId, status: OPEN_STATUSES }}
            emptyTitle="No open issues"
            emptyDescription="Nothing to do in this team."
            create={team ? { project: team.default_project_id } : undefined}
            header={tabs}
          />
        </Animated.View>
      ) : (
        <Animated.View
          key="projects"
          className="flex-1 px-3"
          entering={FadeIn.duration(180)}
          layout={LinearTransition.duration(180)}
        >
          <View className="pb-2">{tabs}</View>
          {projects.isPending ? (
            <LoadingRows rows={3} />
          ) : (
            <Appear>
              <List>
                <ListSection footer={own.length ? undefined : 'This team has no projects.'}>
                  {own.map((project) => (
                    <ListItem
                      key={project.id}
                      title={project.name}
                      description={project.prefix}
                      leading={<Folder size={20} color={muted} />}
                      onPress={() => router.push(`/projects/${project.id}`)}
                    />
                  ))}
                </ListSection>
              </List>
            </Appear>
          )}
        </Animated.View>
      )}
    </Screen>
  );
}

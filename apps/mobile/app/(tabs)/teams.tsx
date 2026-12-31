import { useColor } from '@lurtia/lurt-native';
import { useRouter } from 'expo-router';
import { Users } from 'lucide-react-native';
import { useProjects, useTeams } from '../../src/api/queries';
import { CatalogList } from '../../src/ui/catalog-list';
import { Screen } from '../../src/ui/screen';

export default function Teams() {
  const router = useRouter();
  const teams = useTeams();
  const projects = useProjects();
  const muted = useColor('text-muted');
  const rows = (teams.data ?? []).map((team) => {
    const count = projects.data?.filter((project) => project.team_id === team.id && !project.archived).length;
    return {
      key: team.id,
      title: team.name,
      description: team.access === 'private' ? 'Private' : undefined,
      value: count === undefined ? undefined : `${count} ${count === 1 ? 'project' : 'projects'}`,
      leading: <Users size={20} color={muted} />,
      onPress: () => router.push(`/teams/${team.id}`),
    };
  });
  return (
    <Screen title="Teams">
      <CatalogList
        query={teams}
        sections={[{ rows }]}
        emptyTitle="No teams"
        emptyDescription="Teams you can see show up here."
      />
    </Screen>
  );
}

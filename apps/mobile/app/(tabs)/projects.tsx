import { useColor } from '@lurtia/lurt-native';
import { useRouter } from 'expo-router';
import { Archive, Folder } from 'lucide-react-native';
import { useProjects, useTeams } from '../../src/api/queries';
import { CatalogList } from '../../src/ui/catalog-list';
import { Screen } from '../../src/ui/screen';

export default function Projects() {
  const router = useRouter();
  const projects = useProjects();
  const teams = useTeams();
  const muted = useColor('text-muted');
  const teamName = new Map(teams.data?.map((team) => [team.id, team.name]));
  const rows = (archived: boolean) =>
    (projects.data ?? [])
      .filter((project) => project.archived === archived)
      .map((project) => ({
        key: project.id,
        title: project.name,
        description: [project.prefix, teamName.get(project.team_id)].filter(Boolean).join(' · '),
        leading: archived ? <Archive size={20} color={muted} /> : <Folder size={20} color={muted} />,
        onPress: () => router.push(`/projects/${project.id}`),
      }));
  return (
    <Screen title="Projects">
      <CatalogList
        query={projects}
        sections={[{ rows: rows(false) }, { title: 'Archived', rows: rows(true) }]}
        emptyTitle="No projects"
        emptyDescription="Projects you can see show up here."
      />
    </Screen>
  );
}

'use client';

import { IconBuildingSkyscraper, IconPlus, IconUsers } from '@tabler/icons-react';
import { useRouter } from 'next/navigation';
import type { DocumentPlace, PlaceOption } from '../lib/document/documents';
import { useCreateDocument } from '../lib/document/use-document';
import { routes } from '../lib/routes';
import { useQuery } from '../lib/store';
import { useConnectionGuard } from '../lib/sync/provider';
import { Button } from './button';
import { HeaderButton } from './header-button';
import { Icon } from './icon';
import { Picker, type PickerItem, type PickerSection } from './picker';
import { ProjectGlyph } from './project-icon';

type Props = {
  workspace: string;
  /** Where one can be made. With one place the button makes it there; with more it asks. */
  places: readonly PlaceOption[];
  variant?: 'primary' | 'secondary';
  /** `small` beside a section's heading. */
  size?: 'default' | 'small';
  /** In a page's header: on a phone it is its icon there, like every header action. */
  header?: boolean;
};

function PlaceGlyph({ projectId }: { projectId: string }) {
  const project = useQuery(`new-document-place:${projectId}`, (query) => query.row('project', projectId));
  return project ? <ProjectGlyph project={project} /> : null;
}

/** "New document" (#710): makes an untitled one and opens it. Works offline. */
export function NewDocumentButton({ workspace, places, variant = 'primary', size, header }: Props) {
  const router = useRouter();
  const create = useCreateDocument();
  const { canEdit } = useConnectionGuard();
  const open = places.filter((place) => !place.archived);
  if (open.length === 0) return null;

  const make = async ({ teamId, projectId }: DocumentPlace) => {
    const id = await create({ teamId, projectId });
    if (id) router.push(routes.document(workspace, id));
  };
  const button = (onClick?: () => void) =>
    header ? (
      <HeaderButton icon={IconPlus} aria-disabled={canEdit ? undefined : true} onClick={onClick}>
        New document
      </HeaderButton>
    ) : (
      <Button
        variant={variant}
        size={size}
        icon={IconPlus}
        aria-disabled={canEdit ? undefined : true}
        onClick={onClick}
      >
        New document
      </Button>
    );
  const [only] = open;
  if (open.length === 1 && only) return button(() => canEdit && void make(only));

  // A team and its projects stand together, as in the project picker; typing a team's name finds them all.
  const sections: PickerSection[] = [];
  let team = '';
  for (const place of open) {
    if (!place.projectId) {
      sections.push({ id: place.key, items: [] });
      team = place.teamId ? place.name : '';
    } else if (sections.length === 0) sections.push({ id: place.key, items: [] });
    const items = sections.at(-1)?.items as PickerItem[];
    items.push({
      value: place.key,
      label: place.name,
      // A project wears its own glyph, so it doesn't read as a team.
      leading: place.projectId ? (
        <PlaceGlyph projectId={place.projectId} />
      ) : (
        <Icon as={place.teamId ? IconUsers : IconBuildingSkyscraper} />
      ),
      keywords: team ? [team] : undefined,
      disabled: !canEdit,
    });
  }
  return (
    <Picker
      label="New document in"
      placeholder="Find a team or project…"
      items={sections}
      value={null}
      onValueChange={(key) => {
        const place = open.find((entry) => entry.key === key);
        if (place) void make(place);
      }}
      trigger={button()}
    />
  );
}

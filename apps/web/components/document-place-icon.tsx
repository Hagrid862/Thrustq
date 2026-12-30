'use client';

import { IconBuilding, IconUsers } from '@tabler/icons-react';
import type { DocumentPlace } from '../lib/document/documents';
import { useRow } from '../lib/store';
import { Icon } from './icon';
import { ProjectGlyph } from './project-icon';

/** The mark of a place documents are in (#710): the workspace, a team, or a project with its own icon. Decorative. */
export function DocumentPlaceIcon({ place }: { place: DocumentPlace }) {
  const project = useRow('project', place.projectId);
  if (project) return <ProjectGlyph project={project} />;
  return <Icon as={place.teamId ? IconUsers : IconBuilding} className="shrink-0 text-text-tertiary" />;
}

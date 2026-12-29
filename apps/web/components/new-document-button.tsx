'use client';

import { IconPlus } from '@tabler/icons-react';
import { useRouter } from 'next/navigation';
import type { DocumentPlace, PlaceOption } from '../lib/document/documents';
import { useCreateDocument } from '../lib/document/use-document';
import { routes } from '../lib/routes';
import { useConnectionGuard } from '../lib/sync/provider';
import { Button } from './button';
import { DocumentPlaceIcon } from './document-place-icon';
import { DropdownMenu, type MenuItems } from './menu';

type Props = {
  workspace: string;
  /** Where one can be made. With one place the button makes it there; with more it asks. */
  places: readonly PlaceOption[];
  variant?: 'primary' | 'secondary';
};

/** "New document" (#710): makes an untitled one and opens it. Works offline. */
export function NewDocumentButton({ workspace, places, variant = 'primary' }: Props) {
  const router = useRouter();
  const create = useCreateDocument();
  const { canEdit } = useConnectionGuard();
  const open = places.filter((place) => !place.archived);
  if (open.length === 0) return null;

  const make = async ({ teamId, projectId }: DocumentPlace) => {
    const id = await create({ teamId, projectId });
    if (id) router.push(routes.document(workspace, id));
  };
  const button = (onClick?: () => void) => (
    <Button
      variant={variant}
      size="small"
      // Icon only at the right edge of a phone's header: its 44 px touch target must not stick out of the window.
      className={variant === 'primary' ? 'max-md:mr-1 max-md:aspect-square max-md:px-0' : undefined}
      aria-disabled={canEdit ? undefined : true}
      onClick={onClick}
    >
      <IconPlus aria-hidden size={14} />
      {/* In the page's header (the primary one) a phone has room for the icon only; the name stays. */}
      <span className={variant === 'primary' ? 'max-md:sr-only' : undefined}>New document</span>
    </Button>
  );
  const [only] = open;
  if (open.length === 1 && only) return button(() => canEdit && void make(only));

  const items: MenuItems = open.map((place) => ({
    id: place.key,
    label: place.name,
    leading: <DocumentPlaceIcon place={place} />,
    disabled: !canEdit,
    onSelect: () => void make(place),
  }));
  return <DropdownMenu label="New document in" align="end" items={items} trigger={button()} />;
}

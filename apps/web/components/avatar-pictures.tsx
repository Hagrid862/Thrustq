'use client';

import type { ReactNode } from 'react';
import { AvatarPicturesContext } from '../lib/picture/pictures-context';
import { useQuery } from '../lib/store';

/** Gives every `Avatar` below it the pictures of the people in the local copy (#700), former members too. */
export function AvatarPictures({ children }: { children: ReactNode }) {
  const pictures = useQuery('avatar-pictures', (query) =>
    Object.fromEntries(
      query.rows('user').flatMap((user) => (user.avatar_id ? [[user.id, user.avatar_id] as const] : [])),
    ),
  );
  return <AvatarPicturesContext.Provider value={pictures}>{children}</AvatarPicturesContext.Provider>;
}

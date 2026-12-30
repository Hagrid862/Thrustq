'use client';

import { createContext, useContext } from 'react';

/**
 * Which person has which picture (#700), by user id. Filled from the local copy by `AvatarPictures`; empty outside a
 * workspace (specimens, public pages), where every avatar shows initials. A context of its own, so that `Avatar`
 * brings no store with it to the pages that have none.
 */
export const AvatarPicturesContext = createContext<Readonly<Record<string, string>>>({});

export function useAvatarPictureId(userId: string): string | undefined {
  return useContext(AvatarPicturesContext)[userId];
}

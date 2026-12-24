// Avatars and workspace logos (#700): stored in the database, small, and only three formats.
import { z } from 'zod';
import { uuidSchema } from './sync/types.js';

/** The most bytes a picture may have. The web app sends a 256 by 256 picture, far below this. */
export const PICTURE_MAX_BYTES = 512 * 1024;

/** The most pixels a side may have, read from the file's header: a small file can declare a huge picture. */
export const PICTURE_MAX_SIDE = 4096;

/** The formats taken, told apart by their first bytes. No SVG: it can carry script. */
export const PICTURE_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;
export type PictureType = (typeof PICTURE_TYPES)[number];

/** The answer to an upload or a removal: the picture there is now, `null` for none. */
export const currentPictureSchema = z.object({ pictureId: uuidSchema.nullable() });
export type CurrentPicture = z.infer<typeof currentPictureSchema>;

/** Where a picture is read: by the people who may see it, with their session. */
export const picturePath = (pictureId: string): string => `/api/pictures/${pictureId}`;

export const pictureParamsSchema = z.object({ pictureId: uuidSchema });
export type PictureParams = z.infer<typeof pictureParamsSchema>;

export const workspaceLogoParamsSchema = z.object({ workspaceId: uuidSchema });
export type WorkspaceLogoParams = z.infer<typeof workspaceLogoParamsSchema>;

'use client';

import { picturePath } from '@thrustq/shared';
import type { ComponentPropsWithRef } from 'react';
import { type AvatarColor, avatarColor, initials } from '../lib/avatar';
import { cx } from '../lib/cx';
import { useAvatarPictureId } from '../lib/picture/pictures-context';

/** 18 in rows, 20 in lists, 24 on board cards, 28 in the Inbox, 40 in the sidebar, 16 in picker items, 14 in the issue view's "Created by", 64 where it is changed. */
export type AvatarSize = 14 | 16 | 18 | 20 | 24 | 28 | 40 | 64;

// 20 px uses `type/micro`; the smaller ones `type/avatar-sm`, or two wide initials would not fit the circle.
const sizes: Record<AvatarSize, string> = {
  14: 'size-3.5 text-avatar-sm',
  16: 'size-4 text-avatar-sm',
  18: 'size-4.5 text-avatar-sm',
  20: 'size-5 text-micro',
  24: 'size-6 text-micro',
  28: 'size-7 text-micro',
  40: 'size-10 text-body-medium',
  64: 'size-16 text-section',
};

const swatches: Record<AvatarColor, string> = {
  '01': 'bg-avatar-01',
  '02': 'bg-avatar-02',
  '03': 'bg-avatar-03',
  '04': 'bg-avatar-04',
  '05': 'bg-avatar-05',
  '06': 'bg-avatar-06',
  '07': 'bg-avatar-07',
  '08': 'bg-avatar-08',
  '09': 'bg-avatar-09',
  '10': 'bg-avatar-10',
  '11': 'bg-avatar-11',
  '12': 'bg-avatar-12',
  '13': 'bg-avatar-13',
  '14': 'bg-avatar-14',
  '15': 'bg-avatar-15',
  '16': 'bg-avatar-16',
};

/** A quoted CSS `url()`, so quotes and parentheses in the address can't end it early. */
const cssUrl = (src: string) => `url(${JSON.stringify(src)})`;

type Props = Omit<ComponentPropsWithRef<'span'>, 'children' | 'color' | 'role' | 'aria-label'> & {
  /** The person's name: the accessible name and the source of the initials. */
  name: string;
  /** Picks the swatch, so the color is the same for this person everywhere. */
  userId: string;
  /**
   * A picture. Without it, the person's own from the local copy (#700), by `userId`. The initials stay underneath and
   * show while it loads or when it fails.
   */
  src?: string;
  size?: AvatarSize;
  /** Overrides the swatch picked from `userId`. For specimens. */
  color?: AvatarColor;
};

/**
 * `avatar` (components.md): a circle with `avatar/text` initials on an `avatar/*` swatch, or a picture.
 * Named after the person (accessibility.md); the color alone never tells two people apart.
 */
export function Avatar({ name, userId, src, size = 18, color, className, ...rest }: Props) {
  const own = useAvatarPictureId(userId);
  const picture = src ?? (own ? picturePath(own) : undefined);
  return (
    <span
      role="img"
      aria-label={name}
      className={cx(
        'relative inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full text-avatar-text',
        sizes[size],
        swatches[color ?? avatarColor(userId)],
        className,
      )}
      {...rest}
    >
      {/* Drawn from the attribute by a pseudo-element with an empty text alternative, like `ShortcutHint`: the initials
          are a picture of the person, not words. As text they would be part of a button's visible label, which its name
          ("Assignee: Ada Lovelace") then doesn't contain (WCAG 2.5.3). */}
      <span aria-hidden data-initials={initials(name)} className={'after:content-[attr(data-initials)_/_""]'} />
      {/* A background, not an `<img>`: a picture that fails draws nothing, where `<img>` draws a broken icon. */}
      {picture && (
        <span
          aria-hidden
          className="absolute inset-0 bg-center bg-cover"
          style={{ backgroundImage: cssUrl(picture) }}
        />
      )}
    </span>
  );
}

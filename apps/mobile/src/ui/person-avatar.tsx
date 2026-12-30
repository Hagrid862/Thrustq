import { Avatar, type AvatarProps } from '@lurtia/lurt-native';
import { initialsOf, personName } from '../lib/format';

const COLORS = ['blue', 'violet', 'pink', 'green', 'amber', 'cyan'] as const;

/** A person keeps their colour: it comes from the id. */
export const avatarColor = (id: string) => {
  let sum = 0;
  for (const character of id) sum = (sum + character.charCodeAt(0)) % COLORS.length;
  return COLORS[sum];
};

/**
 * The prop is `avatarSize` on purpose: a list item gives any element in its `leading` a numeric `size` and a `color`,
 * the way it sizes an icon, and `Avatar` crashes on a number.
 */
export function PersonAvatar({
  person,
  avatarSize = 'sm',
}: {
  person: { id: string; name: string | null };
  avatarSize?: AvatarProps['size'];
}) {
  return (
    <Avatar
      size={avatarSize}
      color={avatarColor(person.id)}
      initials={initialsOf(person.name)}
      alt={personName(person)}
    />
  );
}

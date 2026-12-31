import { Avatar, type AvatarProps } from '@lurtia/lurt-native';
import { initialsOf, personName } from '../lib/format';

const COLORS = ['blue', 'violet', 'pink', 'green', 'amber', 'cyan'] as const;

/** A person keeps their colour: it comes from the id. */
export const avatarColor = (id: string) => {
  let sum = 0;
  for (const character of id) sum = (sum + character.charCodeAt(0)) % COLORS.length;
  return COLORS[sum];
};

export function PersonAvatar({
  person,
  size = 'sm',
}: {
  person: { id: string; name: string | null };
  size?: AvatarProps['size'];
}) {
  return (
    <Avatar size={size} color={avatarColor(person.id)} initials={initialsOf(person.name)} alt={personName(person)} />
  );
}

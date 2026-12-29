import { Avatar, type AvatarSize } from '../../../../components/avatar';
import { avatarColors } from '../../../../lib/avatar';
import { Row, Specimen } from '../specimen';

const sizes: AvatarSize[] = [14, 16, 18, 20, 24, 40, 64];

/** A stand-in picture, so the page needs no file and no network. */
const picture =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 20 20'%3E%3Crect width='20' height='20' fill='silver'/%3E%3Ccircle cx='10' cy='8' r='4' fill='gray'/%3E%3Ccircle cx='10' cy='20' r='7' fill='gray'/%3E%3C/svg%3E";

export default function AvatarSection() {
  return (
    <Specimen title="Avatar">
      <Row label="initials">
        {sizes.map((size) => (
          <Avatar key={size} name="Ana Kowalska" userId="ana" size={size} />
        ))}
      </Row>
      <Row label="image">
        {sizes.map((size) => (
          <Avatar key={size} name="Ben Lee" userId="ben" size={size} src={picture} />
        ))}
        <Avatar name="Dan Ruiz" userId="dan" src="data:image/png;base64," />
      </Row>
      <Row label="colors">
        {avatarColors.map((color) => (
          <Avatar key={color} name={`Swatch ${color}`} userId={color} color={color} size={20} />
        ))}
      </Row>
    </Specimen>
  );
}

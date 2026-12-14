import { IconDownload, IconPlus, IconSparkles, IconTrash } from '@tabler/icons-react';
import { Button, type ButtonVariant } from '../../../../components/button';
import { Row, Specimen } from '../specimen';

const variants: [ButtonVariant, string][] = [
  ['primary', 'Create issue'],
  ['secondary', 'Copy prompt'],
  ['text', 'Add sub-issue'],
  ['danger', 'Remove Ana'],
  ['danger-text', 'Delete'],
];

const icons = {
  primary: IconPlus,
  secondary: IconSparkles,
  text: IconPlus,
  danger: IconTrash,
  'danger-text': IconTrash,
};

export default function ButtonSection() {
  return (
    <Specimen title="Button">
      {variants.map(([variant, label]) => (
        <Row key={variant} label={variant}>
          <Button variant={variant}>{label}</Button>
          <Button variant={variant} icon={icons[variant]}>
            {label}
          </Button>
          <Button variant={variant} shortcut="create-issue">
            {label}
          </Button>
          <Button variant={variant} size="small" icon={icons[variant]}>
            {label}
          </Button>
          <Button variant={variant} disabled icon={icons[variant]}>
            {label}
          </Button>
        </Row>
      ))}
      <Row label="aria-disabled">
        <Button aria-disabled icon={IconDownload}>
          Needs a connection
        </Button>
      </Row>
    </Specimen>
  );
}

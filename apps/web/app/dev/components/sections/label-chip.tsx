import { LabelChip, type LabelColor } from '../../../../components/label-chip';
import { Row, Specimen } from '../specimen';

const labels: [LabelColor, string][] = [
  ['red', 'Bug'],
  ['blue', 'Feature'],
  ['purple', 'Design'],
  ['orange', 'Performance'],
  ['green', 'Docs'],
];

export default function LabelChipSection() {
  return (
    <Specimen title="Label chip">
      <Row label="colors">
        {labels.map(([color, name]) => (
          <LabelChip key={color} color={color}>
            {name}
          </LabelChip>
        ))}
      </Row>
      <Row label="truncated">
        <span className="flex w-col-date">
          <LabelChip color="blue">A very long label name</LabelChip>
        </span>
      </Row>
    </Specimen>
  );
}

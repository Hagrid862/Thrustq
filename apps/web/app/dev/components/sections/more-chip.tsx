import { LabelChip } from '../../../../components/label-chip';
import { MoreChip } from '../../../../components/more-chip';
import { Row, Specimen } from '../specimen';

export default function MoreChipSection() {
  return (
    <Specimen title="More chip">
      <Row label="overflow">
        <span className="flex gap-4">
          <LabelChip color="red">Bug</LabelChip>
          <LabelChip color="blue">Feature</LabelChip>
          <MoreChip count={1} />
        </span>
      </Row>
    </Specimen>
  );
}

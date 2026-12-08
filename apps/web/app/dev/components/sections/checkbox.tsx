import { Checkbox } from '../../../../components/checkbox';
import { Row, Specimen } from '../specimen';

export default function CheckboxSection() {
  return (
    <Specimen title="Checkbox">
      <Row label="default">
        <Checkbox label="Todo" />
        <Checkbox label="In Progress" defaultChecked />
        <Checkbox label="Include sub-issues" description="Also shows sub-issues of matching issues" />
      </Row>
      <Row label="error">
        <Checkbox label="I understand this can’t be undone" aria-invalid />
      </Row>
      <Row label="disabled">
        <Checkbox label="Backlog" disabled />
        <Checkbox label="Done" disabled defaultChecked />
      </Row>
    </Specimen>
  );
}

import { Toggle } from '../../../../components/toggle';
import { Row, Specimen } from '../specimen';

export default function ToggleSection() {
  return (
    <Specimen title="Toggle">
      <Row label="default">
        <Toggle label="Show sub-issues" />
        <Toggle label="Show empty groups" defaultChecked />
        <Toggle label="Email notifications" description="A daily summary of new assignments" />
      </Row>
      <Row label="disabled">
        <Toggle label="Show sub-issues" disabled />
        <Toggle label="Show empty groups" disabled defaultChecked />
      </Row>
    </Specimen>
  );
}

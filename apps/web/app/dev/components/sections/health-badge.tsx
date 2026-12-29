import { HealthBadge } from '../../../../components/health-badge';
import { Row, Specimen } from '../specimen';

export default function HealthBadgeSection() {
  return (
    <Specimen title="Health badge">
      <Row label="project">
        <HealthBadge health="on_track" />
        <HealthBadge health="at_risk" />
        <HealthBadge health="off_track" />
      </Row>
    </Specimen>
  );
}

import { CountBadge } from '../../../../components/count-badge';
import { CountPill } from '../../../../components/count-pill';
import { Row, Specimen } from '../specimen';

export default function CountsSection() {
  return (
    <Specimen title="Counts">
      <Row label="sidebar badge">
        <span className="flex items-center gap-2 text-text-primary">
          My issues <CountBadge count={3} label="new" />
        </span>
        <span className="flex items-center gap-2 text-text-primary">
          Inbox <CountBadge count={128} label="unread" />
        </span>
        <span className="flex items-center gap-2 text-text-tertiary">
          Nothing at zero <CountBadge count={0} label="new" />
        </span>
      </Row>
      <Row label="pill">
        <CountPill>0</CountPill>
        <CountPill>12</CountPill>
        <CountPill>1,204</CountPill>
      </Row>
    </Specimen>
  );
}

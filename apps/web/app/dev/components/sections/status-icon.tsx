import { issueStatusSchema } from '@thrustq/shared';
import { StatusIcon, statusNames } from '../../../../components/status-icon';
import { Row, Specimen } from '../specimen';

export default function StatusIconSection() {
  return (
    <Specimen title="Status icon">
      <Row label="14 px">
        {issueStatusSchema.options.map((status) => (
          <span key={status} className="flex items-center gap-1.5">
            <StatusIcon status={status} />
            <span aria-hidden>{statusNames[status]}</span>
          </span>
        ))}
      </Row>
    </Specimen>
  );
}

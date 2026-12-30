import { issuePrioritySchema } from '@thrustq/shared';
import { PriorityIcon, priorityNames } from '../../../../components/priority-icon';
import { Row, Specimen } from '../specimen';

export default function PriorityIconSection() {
  return (
    <Specimen title="Priority icon">
      <Row label="16 px">
        {issuePrioritySchema.options.map((priority) => (
          <span key={priority} className="flex items-center gap-1.5">
            <PriorityIcon priority={priority} />
            <span aria-hidden>{priorityNames[priority]}</span>
          </span>
        ))}
      </Row>
    </Specimen>
  );
}

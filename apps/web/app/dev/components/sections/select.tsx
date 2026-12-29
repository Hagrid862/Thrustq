import { Field } from '../../../../components/field';
import { Select } from '../../../../components/select';
import { Row, Specimen } from '../specimen';

const width = 'w-sidebar max-w-full';

export default function SelectSection() {
  return (
    <Specimen title="Select">
      <Row label="native">
        <Field label="Role" className={width}>
          <Select defaultValue="member">
            <option value="admin">Admin</option>
            <option value="member">Member</option>
            <option value="guest">Guest</option>
          </Select>
        </Field>
        <Field label="Role, disabled" disabled className={width}>
          <Select defaultValue="owner" disabled>
            <option value="owner">Owner</option>
          </Select>
        </Field>
      </Row>
    </Specimen>
  );
}

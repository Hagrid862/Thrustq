import { Textarea } from '../../../../components/textarea';
import { Row, Specimen } from '../specimen';

export default function TextareaSection() {
  return (
    <Specimen title="Textarea">
      <Row label="default">
        <Textarea aria-label="Description" placeholder="Add a description…" className="w-sidebar" />
        <Textarea
          aria-label="Description, filled"
          defaultValue={
            'The redirect after sign-in drops the query string.\nSteps: open a shared link while signed out.'
          }
          className="w-sidebar"
        />
      </Row>
      <Row label="error">
        <Textarea aria-label="Description, invalid" aria-invalid defaultValue="Too short" className="w-sidebar" />
      </Row>
      <Row label="disabled">
        <Textarea
          aria-label="Description, disabled"
          disabled
          defaultValue="Read only for guests"
          className="w-sidebar"
        />
      </Row>
    </Specimen>
  );
}

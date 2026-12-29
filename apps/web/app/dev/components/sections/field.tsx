import { Field } from '../../../../components/field';
import { TextInput } from '../../../../components/text-input';
import { Textarea } from '../../../../components/textarea';
import { Row, Specimen } from '../specimen';

const width = 'w-sidebar max-w-full';

export default function FieldSection() {
  return (
    <Specimen title="Field">
      <Row label="default">
        <Field label="Team name" className={width}>
          <TextInput placeholder="Web" />
        </Field>
        <Field label="Team key" hint="Shown before issue numbers, like WEB-42" className={width}>
          <TextInput defaultValue="WEB" />
        </Field>
      </Row>
      <Row label="error">
        <Field label="Team key" hint="Shown before issue numbers" error="Use 2–5 letters" className={width}>
          <TextInput defaultValue="W" />
        </Field>
        <Field label="Email" error="Enter an email address, like ana@example.com" className={width}>
          <TextInput type="email" defaultValue="ana@" />
        </Field>
      </Row>
      <Row label="textarea">
        <Field label="Description" hint="Markdown works" className={width}>
          <Textarea placeholder="Add a description…" />
        </Field>
      </Row>
      <Row label="disabled">
        <Field label="Workspace URL" hint="Only owners can change it" disabled className={width}>
          <TextInput defaultValue="thrustq" />
        </Field>
      </Row>
    </Specimen>
  );
}

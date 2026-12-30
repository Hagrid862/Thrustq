import { matchRanges } from '@thrustq/shared';
import { HighlightedText } from '../../../../components/highlighted-text';
import { Row, Specimen } from '../specimen';

const text = 'The redirect after sign-in drops the query string.';

export default function HighlightedTextSection() {
  return (
    <Specimen title="Highlighted text">
      <Row label="search match">
        <p className="text-text-primary">
          <HighlightedText text={text} ranges={matchRanges(text, ['redirect', 'query'])} />
        </p>
      </Row>
    </Specimen>
  );
}

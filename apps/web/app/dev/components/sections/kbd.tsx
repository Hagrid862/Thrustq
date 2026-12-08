import { Kbd } from '../../../../components/kbd';
import { Row, Specimen } from '../specimen';

export default function KbdSection() {
  return (
    <Specimen title="Keycap">
      <Row label="keys">
        {['C', 'S', 'Esc', '⌘K', '↑↓', 'Enter'].map((key) => (
          <Kbd key={key}>{key}</Kbd>
        ))}
      </Row>
      <Row label="in a tooltip">
        <span className="inline-flex items-center gap-6 rounded-6 border border-border-strong bg-surface-overlay px-8 py-4 text-small text-text-primary">
          Create issue <Kbd>C</Kbd>
        </span>
      </Row>
    </Specimen>
  );
}

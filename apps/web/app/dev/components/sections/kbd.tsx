import { Kbd } from '../../../../components/kbd';
import { ShortcutKeys } from '../../../../components/shortcut-keys';
import { type ShortcutId, shortcutScopes, shortcuts } from '../../../../lib/shortcuts/definitions';
import { Row, Specimen } from '../specimen';

const ids = Object.keys(shortcuts) as ShortcutId[];

export default function KbdSection() {
  return (
    <Specimen title="Keycap">
      <Row label="plain">
        <Kbd>↑↓</Kbd>
      </Row>
      {/* Every shortcut of the registry, as this platform writes it. */}
      {shortcutScopes.map((scope) => (
        <Row key={scope} label={scope}>
          {ids
            .filter((id) => shortcuts[id].scope === scope)
            .map((id) => (
              <span key={id} className="inline-flex items-center gap-1.5 text-small text-text-secondary">
                {shortcuts[id].label} <ShortcutKeys shortcut={id} />
              </span>
            ))}
        </Row>
      ))}
    </Specimen>
  );
}

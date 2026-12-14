import { Markdown } from '../../../../components/markdown';
import { Row, Specimen } from '../specimen';

const description = `Dragging an issue to **Done** on the board doesn't save after a reload. Seen on *Safari* and ~~Chrome~~.

## Steps

1. Open the [Web board](/dev/components) or https://example.com/board.
2. Drag \`WEB-42\` to Done.
3. Reload.

- [x] Reproduced
- [ ] Fixed

> The order is saved, the status is not.

\`\`\`ts
await api.issues.update('WEB-42', { status: 'done' });
\`\`\`

| Browser | Fails |
| --- | :-: |
| Safari | yes |
| Chrome | no |

---

Raw HTML stays text: <script>alert(1)</script>, and [a script link](javascript:alert(1)) is plain text.
![a screenshot](https://example.com/shot.png) is a link, never a loaded image.`;

export default function MarkdownSection() {
  return (
    <Specimen title="Markdown">
      <Row label="description">
        <Markdown className="flex-1">{description}</Markdown>
      </Row>
      <Row label="comment">
        <Markdown className="flex-1">{'Fixed in `a1b2c3`, see www.example.com. Thanks @Ana!'}</Markdown>
      </Row>
    </Specimen>
  );
}

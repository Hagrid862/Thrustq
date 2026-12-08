import { IconDots, IconLayoutSidebar, IconPlus } from '@tabler/icons-react';
import { IconButton } from '../../../../components/icon-button';
import { Row, Specimen } from '../specimen';

export default function IconButtonSection() {
  return (
    <Specimen title="Icon button">
      <Row label="default">
        <IconButton icon={IconDots} label="More" />
        <IconButton icon={IconLayoutSidebar} label="Toggle sidebar" />
        <IconButton icon={IconPlus} label="Add issue" size="small" />
        <IconButton icon={IconDots} label="More" disabled />
      </Row>
      <Row label="primary">
        <IconButton icon={IconPlus} label="Create issue" variant="primary" shortcut="create-issue" />
        <IconButton icon={IconPlus} label="Create issue" variant="primary" size="small" />
        <IconButton icon={IconPlus} label="Create issue" variant="primary" disabled />
      </Row>
      <Row label="offline">
        <IconButton icon={IconPlus} label="Create issue" variant="primary" aria-disabled tooltip="Needs a connection" />
      </Row>
    </Specimen>
  );
}

import { IconDots, IconLayoutSidebar, IconPlus } from '@tabler/icons-react';
import { Button } from '../../../../components/button';
import { IconButton } from '../../../../components/icon-button';
import { Tooltip } from '../../../../components/tooltip';
import { Row, Specimen } from '../specimen';

export default function TooltipSection() {
  return (
    <Specimen title="Tooltip">
      <Row label="shortcut">
        <IconButton icon={IconPlus} label="Create issue" variant="primary" shortcut="C" />
        <IconButton icon={IconLayoutSidebar} label="Toggle sidebar" shortcut="[" />
      </Row>
      <Row label="label only">
        <IconButton icon={IconDots} label="More" />
      </Row>
      <Row label="any control">
        <Tooltip label="Set status" shortcut="S">
          <Button size="small" aria-keyshortcuts="S">
            In progress
          </Button>
        </Tooltip>
        <Tooltip label="Needs a connection">
          <Button size="small" aria-disabled>
            Invite
          </Button>
        </Tooltip>
      </Row>
    </Specimen>
  );
}

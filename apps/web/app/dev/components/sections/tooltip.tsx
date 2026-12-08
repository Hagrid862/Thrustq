import { IconDots, IconLayoutSidebar, IconPlus } from '@tabler/icons-react';
import { Button } from '../../../../components/button';
import { IconButton } from '../../../../components/icon-button';
import { Tooltip } from '../../../../components/tooltip';
import { ariaKeyShortcuts } from '../../../../lib/shortcuts/definitions';
import { Row, Specimen } from '../specimen';

export default function TooltipSection() {
  return (
    <Specimen title="Tooltip">
      <Row label="shortcut">
        <IconButton icon={IconPlus} label="Create issue" variant="primary" shortcut="create-issue" />
        <IconButton icon={IconLayoutSidebar} label="Toggle sidebar" shortcut="toggle-sidebar" />
      </Row>
      <Row label="label only">
        <IconButton icon={IconDots} label="More" />
      </Row>
      <Row label="any control">
        <Tooltip label="Set status" shortcut="issue.set-status">
          <Button size="small" aria-keyshortcuts={ariaKeyShortcuts('issue.set-status')}>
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

'use client';

import { Sidebar, SidebarGroup, SidebarNav } from '@lurtia/lurt';
import { IconInbox, IconSettings, IconUserCircle, IconUserPlus, IconUsersPlus } from '@tabler/icons-react';
import { useState } from 'react';
import { CountBadge } from '../../../../components/count-badge';
import { currentItem, SidebarItem, SidebarRowAction } from '../../../../components/sidebar-item';
import { Specimen } from '../specimen';

export default function SidebarItemSection() {
  const [pressed, setPressed] = useState(0);

  return (
    <Specimen title="Sidebar item">
      <Sidebar
        role="none"
        variant="docked"
        density="compact"
        mode="expanded"
        value={currentItem}
        className="static h-auto w-full max-w-70"
      >
        <SidebarNav aria-label="Sidebar example">
          <SidebarGroup label="Web">
            <SidebarItem icon={IconUserCircle} label="My issues" href="#sidebar-item" selected />
            <SidebarItem
              icon={IconInbox}
              label="Inbox"
              href="#sidebar-item"
              trailing={<CountBadge count={3} label="unread" />}
              action={<SidebarRowAction icon={IconSettings} label="Inbox settings" />}
            />
            <SidebarItem icon={IconUserPlus} label="Invite people" onClick={() => setPressed((count) => count + 1)} />
            <SidebarItem icon={IconUsersPlus} label="New team" unavailable="Needs a connection" />
          </SidebarGroup>
        </SidebarNav>
      </Sidebar>
      <p role="status" className="text-small text-text-tertiary">
        Invite pressed {pressed} times
      </p>
    </Specimen>
  );
}

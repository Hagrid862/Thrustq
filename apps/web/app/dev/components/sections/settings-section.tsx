'use client';

import { useState } from 'react';
import { Button } from '../../../../components/button';
import {
  SettingRow,
  SettingsColumn,
  SettingsMessage,
  SettingsSection,
  settingsRow,
} from '../../../../components/settings-section';
import { Toggle } from '../../../../components/toggle';
import { Specimen } from '../specimen';

export default function SettingsSectionSpecimen() {
  const [offline, setOffline] = useState(false);

  return (
    <Specimen title="Settings section">
      <SettingsColumn>
        <SettingsSection
          headingId="dev-settings-notifications"
          title="Notifications"
          description="What reaches you by email."
          actions={
            <Button size="small" onClick={() => setOffline((value) => !value)}>
              {offline ? 'Go online' : 'Go offline'}
            </Button>
          }
        >
          <SettingRow name="Daily summary" hint="New assignments, once a day">
            <Toggle label="Send it" defaultChecked disabled={offline} />
          </SettingRow>
          <SettingsMessage>{offline ? 'Needs a connection' : null}</SettingsMessage>
          <ul className="flex flex-col gap-1">
            <li className={settingsRow}>
              <span className="flex-1 text-text-primary">ana@example.com</span>
              <Button variant="danger-text" size="small">
                Remove
              </Button>
            </li>
            <li className={settingsRow}>
              <span className="flex-1 text-text-primary">ben@example.com</span>
              <Button variant="danger-text" size="small">
                Remove
              </Button>
            </li>
          </ul>
        </SettingsSection>
      </SettingsColumn>
    </Specimen>
  );
}

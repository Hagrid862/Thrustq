'use client';

import type { GithubAccount } from '@thrustq/shared';
import { useEffect, useState } from 'react';
import {
  authorizeGithubAccount,
  connectGithubAccount,
  disconnectGithubAccount,
  leaveTo,
  readGithubAccount,
  takeGithubReturn,
} from '../lib/git/github-app';
import { toast } from '../lib/toast';
import { Appear } from './appear';
import { Button } from './button';
import { arrival, SettingRow, SettingsSection } from './settings-section';

/**
 * The "GitHub account" tile of the "Profile" page (docs/guides/github-app.md): signing in to GitHub tells the workspace's
 * sync who the person is there. Drawn only in a workspace that has a GitHub App.
 */
export function GithubAccountSection() {
  const [account, setAccount] = useState<GithubAccount | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    // Back from GitHub's sign-in. It takes the code out of the address, so it is sent once.
    const back = takeGithubReturn();
    if (back?.code) {
      void connectGithubAccount(back.code).then(async (answer) => {
        if (answer.ok) {
          setAccount(answer.value);
          toast('GitHub account connected');
          return;
        }
        toast(answer.trouble, { kind: 'rollback' });
        const now = await readGithubAccount();
        if (now.ok) setAccount(now.value);
      });
      return;
    }
    const controller = new AbortController();
    readGithubAccount(controller.signal).then((answer) => {
      // An answer that came from the sign-in is newer. A failure leaves the tile out: the page is about other things.
      if (!controller.signal.aborted && answer.ok) setAccount((current) => current ?? answer.value);
    });
    return () => controller.abort();
  }, []);

  const connect = async () => {
    if (busy) return;
    setBusy(true);
    const answer = await authorizeGithubAccount();
    if (answer.ok) {
      leaveTo(answer.value.url);
      return;
    }
    setBusy(false);
    toast(answer.trouble, { kind: 'rollback' });
  };

  const disconnect = async () => {
    if (busy) return;
    setBusy(true);
    const answer = await disconnectGithubAccount();
    setBusy(false);
    if (answer.ok) {
      setAccount(answer.value);
      toast('GitHub account disconnected');
    } else toast(answer.trouble, { kind: 'rollback' });
  };

  return (
    <Appear>
      {account?.available ? (
        <div className="motion-fade">
          <SettingsSection
            title="GitHub account"
            headingId="github-account-heading"
            description="Matches you with yourself in synced issues: assignees carry over, and what you write on GitHub is yours here."
          >
            {account.login ? (
              <div key="on" className={arrival}>
                <SettingRow name={account.login} hint="Connected">
                  <Button
                    variant="danger-text"
                    size="small"
                    aria-disabled={busy || undefined}
                    onClick={() => void disconnect()}
                  >
                    Disconnect
                  </Button>
                </SettingRow>
              </div>
            ) : (
              <div key="off" className={arrival}>
                <Button
                  variant="secondary"
                  size="small"
                  aria-disabled={busy || undefined}
                  onClick={() => void connect()}
                >
                  Connect GitHub account
                </Button>
              </div>
            )}
          </SettingsSection>
        </div>
      ) : null}
    </Appear>
  );
}

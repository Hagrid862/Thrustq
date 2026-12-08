'use client';

import { ErrorPage } from '../../../../components/error-page';
import { toast } from '../../../../lib/toast';
import { Specimen } from '../specimen';

export default function ErrorPageSection() {
  return (
    <Specimen title="Error page">
      <ErrorPage kind="not-found" />
      <ErrorPage kind="link-expired" onSendNewLink={() => toast('Link sent')} />
      <ErrorPage kind="invite-only" />
      <ErrorPage kind="app-error" onReload={() => toast('Reload')} />
    </Specimen>
  );
}

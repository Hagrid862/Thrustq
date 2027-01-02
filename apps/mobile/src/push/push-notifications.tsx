import { useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useEffect } from 'react';
import { useApi, useSession } from '../auth/session-context';
import { notifications, pushBuilt, pushPath, registerDevice, sendToken } from './push';

/** A failure leaves the app as it is without push: it says why in the log, and tries again at the next start. */
const warn = (error: unknown) => console.warn('Push notifications:', error instanceof Error ? error.message : error);

function SignedInPush() {
  const { request, session, canWrite } = useApi();
  const queries = useQueryClient();
  const router = useRouter();
  const N = notifications();
  // The tap that opened the app, or the newest one since.
  const response = N.useLastNotificationResponse();

  useEffect(() => {
    // A token that can only read changes nothing on the instance.
    if (!canWrite) return;
    registerDevice(request).catch(warn);
    // Apple or Google may give a new token while the app runs.
    const changed = N.addPushTokenListener(({ data }) => {
      sendToken(request, String(data)).catch(warn);
    });
    return () => changed.remove();
  }, [N, request, canWrite]);

  useEffect(() => {
    // With the app open: show it, quietly, and bring the Inbox and its count up to date.
    N.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: false,
        shouldSetBadge: false,
      }),
    });
    const received = N.addNotificationReceivedListener(() => {
      queries.invalidateQueries({ queryKey: ['notifications'] });
    });
    return () => received.remove();
  }, [N, queries]);

  useEffect(() => {
    if (!response) return;
    const path = pushPath(response.notification.request.content.data, session.workspace.id);
    N.clearLastNotificationResponse();
    if (!path) return;
    queries.invalidateQueries({ queryKey: ['notifications'] });
    router.navigate(path);
  }, [N, response, session.workspace.id, queries, router]);

  return null;
}

/** Push notifications of the signed-in person. Renders nothing, and does nothing in a build without push. */
export function PushNotifications() {
  const { session } = useSession();
  return session && pushBuilt() ? <SignedInPush /> : null;
}

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, waitFor } from '@testing-library/react-native';
import { Platform } from 'react-native';
import { forgetDevice, pushPath, registerDevice } from '../src/push/push';
import { PushNotifications } from '../src/push/push-notifications';

const mockNotifications = {
  AndroidImportance: { HIGH: 6 },
  setNotificationChannelAsync: jest.fn(async () => null),
  getPermissionsAsync: jest.fn(),
  requestPermissionsAsync: jest.fn(),
  getDevicePushTokenAsync: jest.fn(async () => ({ type: 'android', data: 'device-token-1' })),
  unregisterForNotificationsAsync: jest.fn(async () => undefined),
  addPushTokenListener: jest.fn(() => ({ remove: jest.fn() })),
  addNotificationReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
  setNotificationHandler: jest.fn(),
  useLastNotificationResponse: jest.fn(),
  clearLastNotificationResponse: jest.fn(),
};
jest.mock('expo-notifications', () => mockNotifications);
jest.mock('expo-application', () => ({ getIosPushNotificationServiceEnvironmentAsync: async () => 'development' }));

const mockNavigate = jest.fn();
jest.mock('expo-router', () => ({ useRouter: () => ({ navigate: mockNavigate }) }));
jest.mock('expo-secure-store', () => ({}));
const mockConstants: { expoConfig?: object } = {};
jest.mock('expo-constants', () => ({
  __esModule: true,
  get default() {
    return mockConstants;
  },
}));

const mockSession = { baseUrl: 'https://tasks.example.com', token: 'tq_x', workspace: { id: 'w1' } };
const mockRequest = jest.fn();
jest.mock('../src/auth/session-context', () => ({
  useSession: () => ({ session: mockSession }),
  useApi: () => ({ request: mockRequest, session: mockSession, canWrite: true }),
}));

const client = () => new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } });
const built = (push: object | undefined) => {
  mockConstants.expoConfig = { extra: push ? { push } : {} };
};
const instance = (config: { ios: boolean; android: boolean }) =>
  mockRequest.mockImplementation(async (path: string) => (path === '/push/devices/config' ? config : {}));
const permission = (granted: boolean, canAskAgain = true) => ({ granted, canAskAgain });

beforeEach(() => {
  jest.clearAllMocks();
  jest.replaceProperty(Platform, 'OS', 'android');
  instance({ ios: true, android: true });
  mockNotifications.getPermissionsAsync.mockResolvedValue(permission(false));
  mockNotifications.requestPermissionsAsync.mockResolvedValue(permission(true));
  mockNotifications.useLastNotificationResponse.mockReturnValue(null);
});
afterEach(() => jest.restoreAllMocks());

describe('registering for push', () => {
  it('does nothing at all in a build without it', async () => {
    for (const push of [undefined, { ios: true, android: false }]) {
      built(push);
      expect(await registerDevice(mockRequest)).toBe(false);
      await forgetDevice(mockSession as never);
    }
    await render(
      <QueryClientProvider client={client()}>
        <PushNotifications />
      </QueryClientProvider>,
    );
    expect(mockRequest).not.toHaveBeenCalled();
    expect(mockNotifications.getPermissionsAsync).not.toHaveBeenCalled();
    expect(mockNotifications.setNotificationHandler).not.toHaveBeenCalled();
    expect(mockNotifications.unregisterForNotificationsAsync).not.toHaveBeenCalled();
  });

  it('asks for no permission when the instance can’t push to this platform', async () => {
    built({ android: true });
    instance({ ios: true, android: false });
    expect(await registerDevice(mockRequest)).toBe(false);
    expect(mockNotifications.getPermissionsAsync).not.toHaveBeenCalled();
  });

  it('asks, then sends the device token', async () => {
    built({ android: true });
    expect(await registerDevice(mockRequest)).toBe(true);
    expect(mockNotifications.setNotificationChannelAsync).toHaveBeenCalledWith('inbox', expect.anything());
    expect(mockRequest).toHaveBeenLastCalledWith('/push/devices', {
      method: 'PUT',
      body: { platform: 'android', token: 'device-token-1' },
    });
  });

  it('says which of Apple’s gateways an iPhone’s token is for', async () => {
    built({ ios: true });
    jest.replaceProperty(Platform, 'OS', 'ios');
    await registerDevice(mockRequest);
    expect(mockRequest).toHaveBeenLastCalledWith('/push/devices', {
      method: 'PUT',
      body: { platform: 'ios', token: 'device-token-1', environment: 'development' },
    });
  });

  it('leaves a refusal alone', async () => {
    built({ android: true });
    mockNotifications.getPermissionsAsync.mockResolvedValue(permission(false, false));
    expect(await registerDevice(mockRequest)).toBe(false);
    expect(mockNotifications.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(mockNotifications.getDevicePushTokenAsync).not.toHaveBeenCalled();
  });

  it('takes the device back on sign-out', async () => {
    built({ android: true });
    await registerDevice(mockRequest);
    const fetched = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{"status":"removed"}'));
    await forgetDevice(mockSession as never);
    expect(fetched).toHaveBeenCalledWith(
      'https://tasks.example.com/api/push/devices',
      expect.objectContaining({ method: 'DELETE', body: JSON.stringify({ token: 'device-token-1' }) }),
    );
    expect(mockNotifications.unregisterForNotificationsAsync).toHaveBeenCalled();
  });
});

describe('a tapped notification', () => {
  const tapped = (data: object) =>
    mockNotifications.useLastNotificationResponse.mockReturnValue({
      notification: { request: { content: { data } } },
    });
  const inApp = () =>
    render(
      <QueryClientProvider client={client()}>
        <PushNotifications />
      </QueryClientProvider>,
    );

  it('opens its issue', async () => {
    built({ android: true });
    tapped({ workspace_id: 'w1', path: '/issues/WEB-1' });
    await inApp();
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/issues/WEB-1'));
    expect(mockNotifications.clearLastNotificationResponse).toHaveBeenCalled();
  });

  it('goes nowhere for another workspace or another address', () => {
    expect(pushPath({ workspace_id: 'w1', path: '/inbox' }, 'w1')).toBe('/inbox');
    expect(pushPath({ workspace_id: 'w2', path: '/inbox' }, 'w1')).toBeNull();
    expect(pushPath({ workspace_id: 'w1', path: 'https://example.com' }, 'w1')).toBeNull();
    expect(pushPath({ workspace_id: 'w1', path: '/issues/../settings' }, 'w1')).toBeNull();
    expect(pushPath({ workspace_id: 'w1' }, 'w1')).toBeNull();
    expect(pushPath(undefined, 'w1')).toBeNull();
  });
});

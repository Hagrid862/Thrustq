import { LurtProvider, useToastManager } from '@lurtia/lurt-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, waitFor } from '@testing-library/react-native';
import { SessionProvider, useApi, useSession } from '../src/auth/session-context';

jest.mock('expo-secure-store', () => ({}));
jest.mock('../src/auth/session-storage', () => ({
  loadSession: async () => ({
    baseUrl: 'https://tasks.example.com',
    token: 'tq_x',
    scope: 'read_write',
    workspace: { id: 'w1' },
  }),
}));

const requests: unknown[] = [];
let toast: () => void = () => undefined;

function SignedIn() {
  const { request } = useApi();
  const { add } = useToastManager();
  requests.push(request);
  toast = () => add({ title: 'Saved' });
  return null;
}

function App() {
  return useSession().session ? <SignedIn /> : null;
}

// An effect that depends on `request` would run again for every toast, and registering for push is one.
it('keeps the same `request` as toasts come and go', async () => {
  await render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { gcTime: 0 } } })}>
      <LurtProvider>
        <SessionProvider>
          <App />
        </SessionProvider>
      </LurtProvider>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(requests.length).toBeGreaterThan(0));
  const before = requests.length;
  await act(async () => toast());

  expect(requests.length).toBeGreaterThan(before);
  expect(new Set(requests).size).toBe(1);
});

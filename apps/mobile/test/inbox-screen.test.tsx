import { LurtProvider } from '@lurtia/lurt-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import InboxScreen from '../app/(tabs)/inbox';
import { IssueForm } from '../src/features/issue/issue-form';

const mockPush = jest.fn();
const mockBack = jest.fn();
const mockDispatch = jest.fn();
let mockPrevent: { on: boolean; run: (event: { data: { action: unknown } }) => void };

jest.mock('expo-router', () => ({
  useRouter: () => ({ push: mockPush, back: mockBack, replace: jest.fn(), canGoBack: () => true }),
  useNavigation: () => ({ dispatch: mockDispatch }),
  usePreventRemove: (on: boolean, run: (event: { data: { action: unknown } }) => void) => {
    mockPrevent = { on, run };
  },
  useFocusEffect: () => undefined,
}));
jest.mock('expo-secure-store', () => ({ getItemAsync: jest.fn(async () => null), setItemAsync: jest.fn() }));

const mockSession = {
  baseUrl: 'https://tasks.example.com',
  token: 'tq_x',
  scope: 'read_write',
  workspace: { id: 'w1', name: 'Seed' },
  user: { id: 'u1' },
};
const mockRequest = jest.fn();
jest.mock('../src/auth/session-context', () => ({
  useApi: () => ({ request: mockRequest, session: mockSession, workspace: '/workspaces/w1', canWrite: true }),
}));

const note = (id: string, read_at: string | null) => ({
  id,
  type: 'commented',
  issue: { id: `i${id}`, key: `WEB-${id}`, title: `Issue ${id}`, status: 'todo' },
  actor: { id: 'u2', name: 'Ada' },
  comment_id: null,
  data: {},
  read_at,
  created_at: new Date().toISOString(),
});

const inApp = (children: React.ReactNode) =>
  render(
    <LurtProvider>
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
        {children}
      </QueryClientProvider>
    </LurtProvider>,
  );

beforeEach(() => jest.clearAllMocks());

describe('the Inbox', () => {
  beforeEach(() =>
    mockRequest.mockImplementation(async (path: string) =>
      path.endsWith('/notifications')
        ? { items: [note('1', null), note('2', new Date().toISOString())], next_cursor: null }
        : {},
    ),
  );

  it('marks an unread one read and opens its issue', async () => {
    await inApp(<InboxScreen />);
    await fireEvent.press(await screen.findByRole('button', { name: /WEB-1: Issue 1, unread/ }));
    expect(mockPush).toHaveBeenCalledWith('/issues/WEB-1');
    await waitFor(() =>
      expect(mockRequest).toHaveBeenCalledWith('/notifications/read', { method: 'POST', body: { ids: ['1'] } }),
    );
  });

  it('archives from the row, for a screen reader too', async () => {
    await inApp(<InboxScreen />);
    const row = await screen.findByRole('button', { name: /WEB-2: Issue 2, read/ });
    await fireEvent(row, 'accessibilityAction', { nativeEvent: { actionName: 'Archive' } });
    await waitFor(() =>
      expect(mockRequest).toHaveBeenCalledWith(
        '/notifications/2/archived',
        expect.objectContaining({ method: 'PUT', body: { archived: true } }),
      ),
    );
  });
});

describe('leaving an edit', () => {
  const issue = {
    id: 'i1',
    key: 'WEB-1',
    title: 'Old title',
    description: '',
    description_version: 1,
    status: 'todo',
    status_id: null,
    priority: 'none',
    assignee: null,
    due_date: null,
    project: { id: 'p1', name: 'Web', team_id: 't1' },
  } as never;

  beforeEach(() => mockRequest.mockResolvedValue({ projects: [], members: [], team_statuses: [] }));

  it('goes at once when nothing changed, and asks when something did', async () => {
    await inApp(<IssueForm issue={issue} />);
    expect(mockPrevent.on).toBe(false);
    await fireEvent.changeText(screen.getByDisplayValue('Old title'), 'New title');
    expect(mockPrevent.on).toBe(true);
    const action = { type: 'GO_BACK' };
    await act(async () => mockPrevent.run({ data: { action } }));
    expect(mockDispatch).not.toHaveBeenCalled();
    await fireEvent.press(await screen.findByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(mockDispatch).toHaveBeenCalledWith(action));
  });
});

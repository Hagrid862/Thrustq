import { List, ListItem, ListSection, LurtProvider } from '@lurtia/lurt-native';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import SignIn from '../app/sign-in';
import { IssueRow } from '../src/ui/issue-row';
import { IssueMarkdown } from '../src/ui/markdown';
import { PersonAvatar } from '../src/ui/person-avatar';

const mockSignIn = jest.fn();
jest.mock('../src/auth/session-context', () => ({ useSession: () => ({ signIn: mockSignIn }) }));
jest.mock('expo-secure-store', () => ({ getItemAsync: jest.fn(async () => null), setItemAsync: jest.fn() }));

const inApp = (children: ReactNode) => render(<LurtProvider>{children}</LurtProvider>);

const answers = (routes: Record<string, unknown>) => {
  globalThis.fetch = jest.fn(async (url: string, init: RequestInit) => {
    const body = routes[`${init.method} ${url.replace('https://tasks.example.com/api', '').split('?')[0]}`];
    return { status: 200, ok: true, text: async () => JSON.stringify(body ?? {}) } as Response;
  }) as typeof fetch;
};

describe('the sign-in screen', () => {
  it('says what is wrong with the address before it sends anything', async () => {
    globalThis.fetch = jest.fn() as typeof fetch;
    await inApp(<SignIn />);
    await fireEvent.changeText(screen.getByTestId('instance-address'), 'http://tasks.example.com');
    await fireEvent.press(screen.getByTestId('send-code'));
    expect(await screen.findByText(/Use https/)).toBeTruthy();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('asks for the code once the email is on its way', async () => {
    answers({ 'GET /health': { status: 'ok' }, 'POST /auth/sign-in': { status: 'email_sent' } });
    await inApp(<SignIn />);
    await fireEvent.changeText(screen.getByTestId('instance-address'), 'tasks.example.com');
    await fireEvent.changeText(screen.getByTestId('email'), 'Ada@Example.test');
    await fireEvent.press(screen.getByTestId('send-code'));
    expect(await screen.findByText('Enter the 6-digit code sent to ada@example.test.')).toBeTruthy();
  });

  // A secret field that leaves the screen with its text makes iOS offer to save it in Passwords.
  it('empties the token field before it signs in', async () => {
    answers({
      'GET /health': { status: 'ok' },
      'GET /auth/me': { user: { id: 'u1' }, workspace: { id: 'w1', name: 'Seed' } },
      'GET /tokens/self': { scope: 'read' },
    });
    await inApp(<SignIn />);
    await fireEvent.press(screen.getByText('API token', { includeHiddenElements: true }));
    await fireEvent.changeText(screen.getByTestId('instance-address'), 'tasks.example.com');
    await fireEvent.changeText(screen.getByTestId('api-token'), 'tq_secret');
    await fireEvent.press(screen.getByTestId('use-token'));
    await waitFor(() => expect(mockSignIn).toHaveBeenCalled());
    // The screen is still up while the session is written to the Keychain.
    expect(screen.getByTestId('api-token').props.value).toBe('');
  });
});

describe('an issue row', () => {
  it('reads as one thing: key, title, status, priority and person', async () => {
    const onPress = jest.fn();
    await inApp(
      <IssueRow
        onPress={onPress}
        issue={
          {
            id: 'i1',
            key: 'WEB-42',
            title: 'Fix the login redirect',
            status: 'in_progress',
            status_name: null,
            priority: 'high',
            assignee: { id: 'u1', name: 'Ada Lovelace' },
            labels: [{ id: 'l1', name: 'Bug', color: 'red' }],
            due_date: null,
          } as never
        }
      />,
    );
    await fireEvent.press(
      screen.getByRole('button', {
        name: 'WEB-42, Fix the login redirect, In Progress, High priority, assigned to Ada Lovelace',
      }),
    );
    await waitFor(() => expect(onPress).toHaveBeenCalled());
  });
});

describe('a person in a list item', () => {
  // The list item sizes its `leading` like an icon; the avatar must not take that number as its size.
  it('draws at the leading edge', async () => {
    await inApp(
      <List>
        <ListSection>
          <ListItem title="Account" leading={<PersonAvatar person={{ id: 'u1', name: 'Ada Lovelace' }} />} />
        </ListSection>
      </List>,
    );
    expect(screen.getByText('AL', { includeHiddenElements: true })).toBeTruthy();
  });
});

describe('the text of an issue', () => {
  it('loads no image, and shows where it points as a link', async () => {
    const text = '![tracker](https://elsewhere.example/pixel.png)';
    await inApp(<IssueMarkdown>{text}</IssueMarkdown>);
    expect(screen.getByRole('link', { name: 'tracker' })).toBeTruthy();
    expect(JSON.stringify(screen.toJSON())).not.toContain('"source"');
  });
});

import { LurtProvider } from '@lurtia/lurt-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { IssueProperties } from '../src/features/issue/properties';

jest.mock('../src/auth/session-context', () => ({
  useApi: () => ({ canWrite: true, session: { user: { id: 'u1' } } }),
}));
jest.mock('../src/api/queries', () => ({
  useMembers: () => ({ data: [], isPending: false }),
  useTeamStatuses: () => ({ data: [] }),
  useUpdateIssue: () => ({ mutate: jest.fn() }),
}));

const issue = {
  id: 'i1',
  status: 'todo',
  status_id: null,
  status_name: null,
  priority: 'none',
  assignee: null,
  due_date: null,
  project: { id: 'p1', name: 'Web app', team_id: 't1' },
} as never;

const open = async (property: string) => {
  await render(
    <LurtProvider>
      <IssueProperties issue={issue} routeKey="APP-1" />
    </LurtProvider>,
  );
  await fireEvent.press(screen.getByTestId(`property-${property}`));
};

describe('the properties of an issue', () => {
  it.each(['status', 'priority'])('offers the %s without a search field', async (property) => {
    await open(property);
    expect(screen.queryByPlaceholderText('Search…', { includeHiddenElements: true })).toBeNull();
    expect(screen.getAllByRole('radio', { includeHiddenElements: true }).length).toBeGreaterThan(3);
  });

  it('can be searched for a person', async () => {
    await open('assignee');
    expect(screen.getByPlaceholderText('Search…', { includeHiddenElements: true })).toBeTruthy();
  });
});

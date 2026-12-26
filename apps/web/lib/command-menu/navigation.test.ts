import { describe, expect, it, vi } from 'vitest';
import { shortcuts } from '../shortcuts/definitions';
import { Query } from '../store';
import { ANA, BEN, CAL, sidebarStore } from '../store/sidebar-fixture';
import type { Command, CommandRunContext, CommandStep } from './commands';
import { navigationCommands, selectNavigationTargets } from './navigation';
import { resolveResults } from './results';

// What the command menu offers to go to (#193): the sidebar's rules, read from the local copy.

const store = sidebarStore();
const build = (userId: string, owner = false) => {
  const go = vi.fn();
  const targets = selectNavigationTargets(new Query(store), userId, 'acme');
  const commands = navigationCommands({ workspace: 'acme', role: owner ? 'owner' : 'member', targets, go });
  return { go, targets, commands };
};
const titles = (commands: readonly Command[]) => commands.map((entry) => entry.title);
const menu = (): CommandRunContext => ({ close: vi.fn(), afterClose: vi.fn() });

describe('navigation commands', () => {
  it('offers the pages, and every team and project by name only once something is typed', () => {
    const { commands } = build(BEN);
    const source = [{ id: 'nav', commands }];
    expect(resolveResults({ sources: source, query: '' }).flat.map((entry) => entry.title)).toEqual([
      'Go to Inbox',
      'Go to Search',
      'Go to My issues',
      'Go to Documents',
      'Go to Insights',
      'Go to Dashboard',
      'Go to Archive',
      'Go to Trash',
      'Go to Labels',
      'Go to Templates',
      'Go to team…',
      'Go to project…',
      'Go to Projects',
      'Go to Initiatives',
      'Go to Timeline',
      'Go to Members',
      'Go to Teams',
      'Go to Settings',
    ]);
    expect(resolveResults({ sources: source, query: 'secu' }).flat.map((entry) => entry.title)).toEqual([
      'Go to project Security',
    ]);
  });

  it('lists only what the person can see: a member never gets a private project they are not in', () => {
    const everything = titles(build(BEN).commands).join('\n');
    expect(everything).toContain('Go to project Security');
    expect(everything).toContain('Go to project Website');
    expect(everything).not.toContain('Ops');
    expect(everything).not.toContain('Old');
    expect(everything).not.toContain('Mobile');
    expect(everything).not.toContain('Go to team Apps');
  });

  it('shows an owner every team and every project that is not archived, and every page of Settings', () => {
    const { commands } = build(ANA, true);
    const all = titles(commands);
    expect(all).toContain('Go to team Apps');
    expect(all).toContain('Go to project Ops');
    expect(all).toContain('Go to project Mobile');
    expect(all).not.toContain('Go to project Old');
    expect(all).toContain('Go to General');
    expect(all).toContain('Go to Webhooks');
    expect(all).toContain('Go to Integrations');
    const member = titles(build(BEN).commands);
    expect(member).not.toContain('Go to General');
    expect(member).not.toContain('Go to Webhooks');
    expect(member).not.toContain('Go to Integrations');
  });

  it('leads "Go to Settings" to the workspace’s page for an owner and to the person’s own for a member', () => {
    for (const [userId, owner, href] of [
      [ANA, true, '/acme/settings'],
      [BEN, false, '/acme/settings/profile'],
    ] as const) {
      const { commands, go } = build(userId, owner);
      commands.find((entry) => entry.id === 'go:settings')?.run(menu());
      expect(go).toHaveBeenCalledWith(href);
    }
  });

  it('has no steps for someone in no team, and never lists inviting', () => {
    const { commands } = build(CAL);
    expect(titles(commands)).toEqual([
      'Go to Inbox',
      'Go to Search',
      'Go to My issues',
      'Go to Documents',
      'Go to Insights',
      'Go to Dashboard',
      'Go to Archive',
      'Go to Trash',
      'Go to Labels',
      'Go to Templates',
      'Go to Projects',
      'Go to Initiatives',
      'Go to Timeline',
      'Go to Members',
      'Go to Teams',
      'Go to Settings',
      'Go to Profile',
      'Go to Preferences',
      'Go to Notifications',
      'Go to Sessions',
      'Go to API tokens',
    ]);
    for (const entry of build(ANA, true).commands) {
      expect(`${entry.id} ${entry.title} ${entry.keywords?.join(' ') ?? ''}`).not.toMatch(/invit/i);
    }
  });

  it('opens a page and closes the menu', () => {
    const { commands, go } = build(BEN);
    const run = menu();
    commands.find((entry) => entry.id === 'go:my-issues')?.run(run);
    expect(run.close).toHaveBeenCalled();
    expect(go).toHaveBeenCalledWith('/acme/my-issues');
    commands.find((entry) => entry.id === 'go:inbox')?.run(menu());
    expect(go).toHaveBeenLastCalledWith('/acme/inbox');
    commands.find((entry) => entry.title === 'Go to project Security')?.run(menu());
    expect(go).toHaveBeenLastCalledWith('/acme/project/SEC');
  });

  it('continues in a step with the projects by name and their team beside them', () => {
    const { commands, go } = build(BEN);
    const opener = commands.find((entry) => entry.id === 'go:project');
    expect(opener?.opensStep).toBe(true);
    const step = opener?.run(menu()) as CommandStep;
    expect(step.title).toBe('Go to project');
    expect(step.placeholder).toBe('Find a project…');
    expect(step.commands.map((entry) => [entry.title, entry.description])).toEqual([
      ['Triage', 'Web'],
      ['Security', 'Web'],
      ['Website', 'Web'],
    ]);
    step.commands[1]?.run(menu());
    expect(go).toHaveBeenCalledWith('/acme/project/SEC');
  });

  it('finds a project by its prefix', () => {
    const results = resolveResults({ sources: [{ id: 'nav', commands: build(BEN).commands }], query: 'site' });
    expect(results.flat.map((entry) => entry.title)).toEqual(['Go to project Website']);
  });

  it('uses no shortcut of its own: a shortcut shown is one of the table', () => {
    for (const entry of build(ANA, true).commands) {
      if (entry.shortcut) expect(shortcuts).toHaveProperty(entry.shortcut);
    }
  });
});

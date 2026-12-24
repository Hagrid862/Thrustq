import { describe, expect, it } from 'vitest';
import { type ChatEvent, chatBody, plainExcerpt } from './webhook-chat.js';

const issue = {
  key: 'WEB-1',
  title: 'Fix <!channel> & @everyone [x](https://evil.test)',
  url: 'https://t.test/w/issue/WEB-1',
};
const event: ChatEvent = { type: 'issue.created', actor: 'Kim', issue };

describe('chatBody', () => {
  it('escapes a title for Slack, so it can’t ping the channel', () => {
    const { text } = JSON.parse(chatBody('slack', event));
    expect(text).toBe(
      'Kim created <https://t.test/w/issue/WEB-1|WEB-1>: Fix &lt;!channel&gt; &amp; @everyone [x](https://evil.test)',
    );
  });

  it('pings nobody on Discord and hides no link', () => {
    const body = JSON.parse(chatBody('discord', event));
    expect(body.allowed_mentions).toEqual({ parse: [] });
    expect(body.content).toContain('[WEB-1](<https://t.test/w/issue/WEB-1>)');
    expect(body.content).toContain('\\[x\\]\\(https://evil.test\\)');
  });

  it('leaves a bare address whole, and escapes what is around it', () => {
    const address = 'https://x.test/my_repo/a_(b)#c*d';
    const titled = { ...event, issue: { ...issue, title: `see (${address}). _now_` } };
    expect(JSON.parse(chatBody('discord', titled)).content).toContain(`see \\(${address}\\). \\_now\\_`);
    const trick = { ...event, issue: { ...issue, title: 'http://a.test\\[evil](http://b.test)' } };
    expect(JSON.parse(chatBody('discord', trick)).content).toContain('http://a.test\\\\\\[evil\\]\\(http://b.test\\)');
  });

  it('says a thread was resolved without quoting it again', () => {
    const resolved = { ...event, type: 'comment.updated' as const, comment: 'the text', thread: 'resolved' as const };
    const { text } = JSON.parse(chatBody('slack', resolved));
    expect(text).toContain('Kim resolved a thread on');
    expect(text).not.toContain('the text');
  });

  it('sends Teams an Adaptive Card with a button to the issue', () => {
    const body = JSON.parse(chatBody('teams', event));
    const card = body.attachments[0].content;
    expect(card.type).toBe('AdaptiveCard');
    expect(card.actions).toEqual([{ type: 'Action.OpenUrl', title: 'Open WEB-1', url: issue.url }]);
  });

  it('says what changed, and quotes a comment', () => {
    const changed = { ...event, type: 'issue.updated' as const, changes: [{ field: 'status', to: 'in_review' }] };
    expect(JSON.parse(chatBody('slack', changed)).text).toContain(`Kim moved <${issue.url}|WEB-1> to In Review:`);
    const commented = { ...event, type: 'comment.created' as const, comment: 'Hi [@Sam](mention:1),\n\nlook' };
    expect(JSON.parse(chatBody('slack', commented)).text).toContain('\n> Hi @Sam, look');
  });

  it('keeps a test message free of any issue, and a long one within Discord’s limit', () => {
    expect(JSON.parse(chatBody('slack', { type: 'ping', actor: null, issue: null })).text).toMatch(/^Test message/);
    const long = { ...event, issue: { ...issue, title: '*'.repeat(600) }, comment: '_'.repeat(2000) };
    expect(JSON.parse(chatBody('discord', long)).content.length).toBeLessThanOrEqual(2000);
  });

  it('drops pictures and addresses from an excerpt', () => {
    expect(plainExcerpt('![shot](/a.png) see [docs](https://x.test/secret)')).toBe('see docs');
  });
});

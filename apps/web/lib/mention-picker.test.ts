import { newMentions, parseMentions } from '@thrustq/shared';
import { describe, expect, it } from 'vitest';
import { applyEdit } from './markdown-editing';
import {
  MENTION_LIST_MAX,
  MENTION_QUERY_MAX,
  type MentionPerson,
  matchMentionPeople,
  mentionEdit,
  mentionQueryAt,
} from './mention-picker';

const ADA = '0198a2f6-0000-7000-8000-00000000000a';
const BEN = '0198a2f6-0000-7000-8000-00000000000b';
const people: MentionPerson[] = [
  { id: ADA, name: 'Ada Lovelace', email: 'ada@acme.dev' },
  { id: BEN, name: 'Ben Álvarez', email: 'ben@acme.dev' },
  { id: '0198a2f6-0000-7000-8000-00000000000c', name: 'Cy Adams', email: 'cy@acme.dev' },
  { id: '0198a2f6-0000-7000-8000-00000000000d', name: 'dan@acme.dev', email: 'dan@acme.dev' },
];

/** The text with a `|` where the caret is; the query at that caret. */
const at = (marked: string) => {
  const caret = marked.indexOf('|');
  return mentionQueryAt(marked.replace('|', ''), { start: caret, end: caret });
};

describe('mentionQueryAt', () => {
  it('finds the @ at the start of the text, after a space, after a new line and after an opening bracket', () => {
    expect(at('@|')).toEqual({ start: 0, query: '' });
    expect(at('@ad|')).toEqual({ start: 0, query: 'ad' });
    expect(at('Hi @ad|')).toEqual({ start: 3, query: 'ad' });
    expect(at('Hi\n@ad|')).toEqual({ start: 3, query: 'ad' });
    expect(at('Hi (@ad|')).toEqual({ start: 4, query: 'ad' });
    expect(at('Hi "@ad|')).toEqual({ start: 4, query: 'ad' });
  });

  it('finds the @ before the caret, not the text after it', () => {
    expect(at('Hi @a|da and more')).toEqual({ start: 3, query: 'a' });
  });

  it('does not open inside the label of a mention that is already there', () => {
    expect(at(`[@Ad|a](mention:${ADA})`)).toBeNull();
    expect(at(`Hi [@Ada|](mention:${ADA}) there`)).toBeNull();
    expect(at(`[@Ada| \\[QA\\]](mention:${ADA})`)).toBeNull();
    expect(at(`[@Ada](mention:${ADA}) and @be|`)).toEqual({ start: 57, query: 'be' });
  });

  it('does not open in code, as the other lists don’t', () => {
    expect(at('`@ad|`')).toBeNull();
    expect(at('run `npm i @ty|')).toBeNull();
    expect(at('```\n@Inject|\n```')).toBeNull();
    expect(at('~~~\n@ad|')).toBeNull();
    expect(at('`code` and @ad|')).toEqual({ start: 11, query: 'ad' });
    expect(at('```\ncode\n```\n@ad|')).toEqual({ start: 13, query: 'ad' });
  });

  it('is not a mention in an e-mail address or a word', () => {
    expect(at('write to ada@acme.de|')).toBeNull();
    expect(at('a@|')).toBeNull();
    expect(at('x@b.co |')).toBeNull();
  });

  it('allows spaces in the query, so a full name is found, but not a leading space or a second one in a row', () => {
    expect(at('@Ada Lo|')).toEqual({ start: 0, query: 'Ada Lo' });
    expect(at('@ |')).toBeNull();
    expect(at('meet @ noon|')).toBeNull();
    expect(at('@Ada  |')).toBeNull();
  });

  it('ends at a new line, a second @ or a bracket', () => {
    expect(at('@ada\n|')).toBeNull();
    expect(at('@ada @|')).toEqual({ start: 5, query: '' });
    expect(at('[@Ada](mention:x) |')).toBeNull();
    expect(at('@(|')).toBeNull();
  });

  it('closes when the caret is a selection or when the query is too long', () => {
    expect(mentionQueryAt('@ada', { start: 1, end: 4 })).toBeNull();
    expect(
      mentionQueryAt(`@${'a'.repeat(MENTION_QUERY_MAX)}`, { start: MENTION_QUERY_MAX + 1, end: MENTION_QUERY_MAX + 1 }),
    ).toEqual({ start: 0, query: 'a'.repeat(MENTION_QUERY_MAX) });
    const long = `@${'a'.repeat(MENTION_QUERY_MAX + 1)}`;
    expect(mentionQueryAt(long, { start: long.length, end: long.length })).toBeNull();
  });

  it('is fast on a long text with no mention', () => {
    const text = `${'word '.repeat(40_000)}@`;
    const started = performance.now();
    expect(mentionQueryAt(text, { start: text.length, end: text.length })).toEqual({
      start: text.length - 1,
      query: '',
    });
    expect(performance.now() - started).toBeLessThan(50);
  });
});

describe('matchMentionPeople', () => {
  const names = (query: string) => matchMentionPeople(people, query).map((person) => person.name);

  it('lists everybody for an empty query, in the order given', () => {
    expect(names('')).toEqual(['Ada Lovelace', 'Ben Álvarez', 'Cy Adams', 'dan@acme.dev']);
  });

  it('ranks a name that starts with the query, then a word of the name, then the name, then the e-mail', () => {
    expect(names('ad')).toEqual(['Ada Lovelace', 'Cy Adams']);
    expect(names('love')).toEqual(['Ada Lovelace']);
    expect(names('vel')).toEqual(['Ada Lovelace']);
    expect(names('cy@')).toEqual(['Cy Adams']);
  });

  it('ignores case and accents, and finds a full name with a space', () => {
    expect(names('ALVAREZ')).toEqual(['Ben Álvarez']);
    expect(names('ada lo')).toEqual(['Ada Lovelace']);
  });

  it('finds nobody for a stranger', () => {
    expect(names('zed')).toEqual([]);
  });

  it('shows at most the limit', () => {
    const many = Array.from({ length: 30 }, (_, index) => ({ id: `id-${index}`, name: `Person ${index}` }));
    expect(matchMentionPeople(many, '')).toHaveLength(MENTION_LIST_MAX);
    expect(matchMentionPeople(many, 'person', 3)).toHaveLength(3);
  });
});

describe('mentionEdit', () => {
  const ada = people[0] as MentionPerson;

  it('puts [@Name](mention:<id>) and a space where @query was, the caret after them', () => {
    const edit = mentionEdit('Hi @ad', { start: 3, query: 'ad' }, 6, ada);
    expect(applyEdit('Hi @ad', edit)).toBe(`Hi [@Ada Lovelace](mention:${ADA}) `);
    expect(edit.selection).toEqual({ start: edit.start + edit.insert.length, end: edit.start + edit.insert.length });
  });

  it('adds no space when white space follows', () => {
    expect(applyEdit('Hi @ad there', mentionEdit('Hi @ad there', { start: 3, query: 'ad' }, 6, ada))).toBe(
      `Hi [@Ada Lovelace](mention:${ADA}) there`,
    );
  });

  it('escapes the brackets in a name, and the parser finds the mention again', () => {
    const odd = { id: BEN, name: 'Ben [the] Builder' };
    const text = applyEdit('@b', mentionEdit('@b', { start: 0, query: 'b' }, 2, odd));
    expect(text).toBe(`[@Ben \\[the\\] Builder](mention:${BEN}) `);
    expect(parseMentions(text)).toEqual([BEN]);
    expect(newMentions('', text)).toEqual([BEN]);
  });
});

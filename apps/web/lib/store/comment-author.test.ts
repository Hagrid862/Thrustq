import { describe, expect, it } from 'vitest';
import { Query, selectCommentAuthor } from './query';
import { ANA, DEE, sidebarRows } from './sidebar-fixture';
import { Store } from './store';

function query() {
  const store = new Store();
  store.batch((tx) => {
    tx.replaceConfirmed(sidebarRows);
    tx.setStatus('ready');
  });
  return new Query(store);
}

describe('selectCommentAuthor', () => {
  it('gives the name of a current member', () => {
    expect(selectCommentAuthor(query(), ANA)).toEqual({ name: 'Ana', former: false });
  });

  it('keeps the name of a former member and marks it', () => {
    expect(selectCommentAuthor(query(), DEE)).toEqual({ name: 'Dee', former: true });
  });

  it('is null for someone the directory does not hold', () => {
    expect(selectCommentAuthor(query(), '00000000-0000-4000-8000-00000000ffff')).toBeNull();
  });
});

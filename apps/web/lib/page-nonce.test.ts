// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { pageNonce } from './page-nonce';

describe('pageNonce', () => {
  afterEach(() => {
    document.head.innerHTML = '';
  });

  it('answers the nonce of the scripts the page was sent with', () => {
    const script = document.createElement('script');
    script.setAttribute('nonce', 'abc123');
    document.head.append(script);
    expect(pageNonce()).toBe('abc123');
  });

  it('is undefined where no script has one', () => {
    expect(pageNonce()).toBeUndefined();
  });
});

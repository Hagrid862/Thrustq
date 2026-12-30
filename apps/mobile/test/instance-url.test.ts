import { parseInstanceUrl } from '../src/lib/instance-url';

const url = (input: string) => {
  const parsed = parseInstanceUrl(input);
  return parsed.ok ? parsed.url : null;
};

describe('parseInstanceUrl', () => {
  it('keeps only the origin and defaults to https', () => {
    expect(url(' tasks.example.com ')).toBe('https://tasks.example.com');
    expect(url('https://Tasks.Example.com/sign-in?x=1#y')).toBe('https://tasks.example.com');
    expect(url('https://tasks.example.com:443/')).toBe('https://tasks.example.com');
    expect(url('https://tasks.example.com:8443')).toBe('https://tasks.example.com:8443');
  });

  it('allows plain http only for this machine and private networks', () => {
    expect(url('http://localhost:3000/')).toBe('http://localhost:3000');
    expect(url('localhost:3000')).toBe('http://localhost:3000');
    expect(url('192.168.1.20:3000')).toBe('http://192.168.1.20:3000');
    expect(url('nas.local')).toBe('http://nas.local');
    expect(url('http://[::1]:3000')).toBe('http://[::1]:3000');
    expect(url('http://tasks.example.com')).toBeNull();
    expect(url('http://172.32.0.1')).toBeNull();
    expect(url('http://10.0.0.1.example.com')).toBeNull();
  });

  it('refuses what is not an address of a web app', () => {
    for (const input of [
      '',
      'two words',
      'ftp://example.com',
      'https://user:secret@example.com',
      'https://',
      'https://exa$mple.com',
      'example.com:99999',
      'javascript:alert(1)',
    ]) {
      expect([input, url(input)]).toEqual([input, null]);
    }
  });
});

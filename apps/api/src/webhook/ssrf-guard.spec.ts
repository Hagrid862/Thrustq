import { describe, expect, it, vi } from 'vitest';
import { checkDestination, isAllowedAddress, type Resolver, UnsafeDestinationError } from './ssrf-guard.js';

// The SSRF guard (#443, P13): a table of addresses by class, every way to write an address the parser has to see
// through, names that resolve to an address of a class, and DNS rebinding.

const PUBLIC_V4 = [
  '93.184.216.34',
  '8.8.8.8',
  '1.1.1.1',
  '172.15.255.255',
  '172.32.0.0',
  '100.63.255.255',
  '100.128.0.0',
];
const PUBLIC_V6 = [
  '2606:2800:220:1:248:1893:25c8:1946',
  '2001:4860:4860::8888',
  '2a00:1450:4009:81f::200e',
  '2001:200::1',
];

const HOSTILE: readonly [string, string][] = [
  // IPv4
  ['this network', '0.0.0.0'],
  ['this network, 0/8', '0.1.2.3'],
  ['private 10/8', '10.0.0.1'],
  ['private 10/8 end', '10.255.255.255'],
  ['carrier-grade NAT', '100.64.0.1'],
  ['carrier-grade NAT end', '100.127.255.255'],
  ['loopback', '127.0.0.1'],
  ['loopback, another', '127.255.255.254'],
  ['link-local', '169.254.1.1'],
  ['cloud metadata (AWS, GCP, Azure)', '169.254.169.254'],
  ['private 172.16/12', '172.16.0.1'],
  ['private 172.16/12 end', '172.31.255.255'],
  ['IETF protocol assignments', '192.0.0.8'],
  ['documentation 192.0.2/24', '192.0.2.1'],
  ['6to4 relay anycast', '192.88.99.1'],
  ['private 192.168/16', '192.168.1.1'],
  ['benchmarking', '198.18.0.1'],
  ['benchmarking end', '198.19.255.255'],
  ['documentation 198.51.100/24', '198.51.100.7'],
  ['documentation 203.0.113/24', '203.0.113.7'],
  ['multicast', '224.0.0.1'],
  ['multicast end', '239.255.255.255'],
  ['reserved 240/4', '240.0.0.1'],
  ['broadcast', '255.255.255.255'],
  // IPv6
  ['unspecified', '::'],
  ['loopback', '::1'],
  ['loopback, brackets', '[::1]'],
  ['unique local fc00::/7', 'fc00::1'],
  ['unique local, Railway private network fd12::/16', 'fd12:3456:789a::1'],
  ['link-local fe80::/10', 'fe80::1'],
  ['site-local fec0::/10', 'fec0::1'],
  ['multicast ff00::/8', 'ff02::1'],
  ['IPv4-compatible', '::7f00:1'],
  ['IPv4-compatible, dotted', '::127.0.0.1'],
  ['IPv4-mapped loopback', '::ffff:127.0.0.1'],
  ['IPv4-mapped loopback, hex', '::ffff:7f00:1'],
  ['IPv4-mapped loopback, long', '0:0:0:0:0:ffff:127.0.0.1'],
  ['IPv4-mapped private 10/8', '::ffff:10.0.0.1'],
  ['IPv4-mapped private, hex', '::ffff:a00:1'],
  ['IPv4-mapped metadata', '::ffff:169.254.169.254'],
  ['IPv4-mapped metadata, hex', '::ffff:a9fe:a9fe'],
  ['IPv4-mapped private 192.168', '::ffff:c0a8:101'],
  ['NAT64 of loopback', '64:ff9b::7f00:1'],
  ['NAT64 of metadata', '64:ff9b::a9fe:a9fe'],
  ['NAT64 local-use', '64:ff9b:1::1'],
  ['discard prefix', '100::1'],
  ['Teredo', '2001:0:4136:e378:8000:63bf:3fff:fdd2'],
  ['IETF protocol assignments', '2001:1::1'],
  ['documentation', '2001:db8::1'],
  ['6to4 of loopback', '2002:7f00:1::1'],
  ['6to4', '2002:c0a8:101::1'],
  ['documentation 3fff::/20', '3fff::1'],
  ['not an address', 'not-an-ip'],
  ['a zone id', 'fe80::1%eth0'],
  ['a malformed address', '2001:db8::1::2'],
];

describe('isAllowedAddress', () => {
  it.each(PUBLIC_V4.map((a) => [a]))('allows the public IPv4 address %s', (address) => {
    expect(isAllowedAddress(address)).toBe(true);
  });

  it.each(PUBLIC_V6.map((a) => [a]))('allows the public IPv6 address %s', (address) => {
    expect(isAllowedAddress(address)).toBe(true);
  });

  it.each(HOSTILE)('refuses %s: %s', (_, address) => {
    expect(isAllowedAddress(address)).toBe(false);
  });

  it('reads an IPv4 address written as IPv6 as that IPv4 address', () => {
    expect(isAllowedAddress('::ffff:8.8.8.8')).toBe(true);
    expect(isAllowedAddress('::ffff:808:808')).toBe(true);
    expect(isAllowedAddress('::ffff:10.0.0.1')).toBe(false);
  });

  describe('with loopback allowed (development)', () => {
    it.each([['127.0.0.1'], ['127.9.9.9'], ['::1'], ['[::1]'], ['::ffff:127.0.0.1']])('allows %s', (address) => {
      expect(isAllowedAddress(address, true)).toBe(true);
    });

    it('allows nothing else that is not public', () => {
      for (const [, address] of HOSTILE) {
        if (
          [
            '127.0.0.1',
            '127.255.255.254',
            '::1',
            '[::1]',
            '::ffff:127.0.0.1',
            '::ffff:7f00:1',
            '0:0:0:0:0:ffff:127.0.0.1',
          ].includes(address)
        )
          continue;
        expect(isAllowedAddress(address, true), address).toBe(false);
      }
    });
  });
});

const production = { production: true, allowLoopback: false };
const resolveTo =
  (...addresses: string[]): Resolver =>
  async () =>
    addresses;

async function refusal(promise: Promise<unknown>): Promise<string | null> {
  try {
    await promise;
    return null;
  } catch (error) {
    if (error instanceof UnsafeDestinationError) return error.code;
    throw error;
  }
}

describe('checkDestination', () => {
  it('lets a public name through and returns every address that was checked', async () => {
    const result = await checkDestination(
      'https://hooks.example.test/x?y=1',
      resolveTo('93.184.216.34', '2606:2800::1'),
      production,
    );
    expect(result).toMatchObject({ hostname: 'hooks.example.test', addresses: ['93.184.216.34', '2606:2800::1'] });
    expect(result.url.pathname).toBe('/x');
  });

  it.each(HOSTILE.filter(([, address]) => address !== 'not-an-ip'))(
    'refuses a name that resolves to %s (%s)',
    async (_, address) => {
      expect(await refusal(checkDestination('https://innocent.example.test/', resolveTo(address), production))).toBe(
        'address_not_allowed',
      );
    },
  );

  it('refuses a name when any one of its addresses is not public', async () => {
    const resolve = resolveTo('93.184.216.34', '10.0.0.5');
    expect(await refusal(checkDestination('https://mixed.example.test/', resolve, production))).toBe(
      'address_not_allowed',
    );
    const v6 = resolveTo('2606:2800::1', '::ffff:127.0.0.1');
    expect(await refusal(checkDestination('https://mixed.example.test/', v6, production))).toBe('address_not_allowed');
  });

  describe('an address written in the URL', () => {
    it.each([
      ['https://127.0.0.1/'],
      ['https://10.0.0.1:8443/hook'],
      ['https://169.254.169.254/latest/meta-data/'],
      ['https://[::1]/'],
      ['https://[::ffff:127.0.0.1]/'],
      ['https://[::ffff:7f00:1]/'],
      ['https://[fd12::1]/'],
      ['https://[fe80::1]/'],
      // The URL parser writes these as dotted quads before the guard sees them:
      ['https://2130706433/'], // decimal for 127.0.0.1
      ['https://0x7f.1/'], // hex and short forms
      ['https://0177.0.0.1/'], // octal
      ['https://127.1/'],
      ['https://0/'],
      ['https://2852039166/'], // decimal for 169.254.169.254
    ])('refuses %s without asking the resolver', async (url) => {
      const resolve = vi.fn<Resolver>(async () => ['93.184.216.34']);
      expect(await refusal(checkDestination(url, resolve, production))).toBe('address_not_allowed');
      expect(resolve).not.toHaveBeenCalled();
    });

    it('allows a public one', async () => {
      const resolve = vi.fn<Resolver>();
      expect((await checkDestination('https://93.184.216.34/x', resolve, production)).addresses).toEqual([
        '93.184.216.34',
      ]);
      expect((await checkDestination('https://[2606:2800::1]:8443/x', resolve, production)).addresses).toEqual([
        '2606:2800::1',
      ]);
      expect(resolve).not.toHaveBeenCalled();
    });
  });

  describe('names that mean this machine or an internal network', () => {
    it.each([
      ['https://localhost/'],
      ['https://LOCALHOST./'],
      ['https://app.localhost/'],
      ['https://api.railway.internal/'],
      ['https://postgres.railway.internal:5432/'],
      ['https://anything.internal/'],
      ['https://printer.local/'],
      ['https://nas.localdomain/'],
    ])('refuses %s without asking the resolver', async (url) => {
      const resolve = vi.fn<Resolver>(async () => ['93.184.216.34']);
      expect(await refusal(checkDestination(url, resolve, production))).toBe('host_not_allowed');
      expect(resolve).not.toHaveBeenCalled();
    });

    it('also refuses them when the resolver would answer with a public address, so a name can not hide an internal one', async () => {
      expect(
        await refusal(checkDestination('https://api.railway.internal/', resolveTo('93.184.216.34'), production)),
      ).toBe('host_not_allowed');
    });
  });

  describe('the URL itself', () => {
    it.each([
      ['http://hooks.example.test/', 'scheme_not_allowed'],
      ['ftp://hooks.example.test/', 'scheme_not_allowed'],
      ['file:///etc/passwd', 'scheme_not_allowed'],
      ['gopher://hooks.example.test/', 'scheme_not_allowed'],
      ['javascript:alert(1)', 'scheme_not_allowed'],
      ['https://user:pass@hooks.example.test/', 'invalid_url'],
      ['not a url', 'invalid_url'],
      ['', 'invalid_url'],
    ])('refuses %j', async (url, code) => {
      expect(await refusal(checkDestination(url, resolveTo('93.184.216.34'), production))).toBe(code);
    });

    it('refuses http in production even to a public address', async () => {
      expect(await refusal(checkDestination('http://93.184.216.34/', resolveTo(), production))).toBe(
        'scheme_not_allowed',
      );
    });
  });

  describe('resolution', () => {
    it('refuses a name that does not resolve, and one with no address', async () => {
      const failing: Resolver = async () => {
        throw new Error('ENOTFOUND secret.internal.example');
      };
      expect(await refusal(checkDestination('https://nope.example.test/', failing, production))).toBe('dns_failed');
      expect(await refusal(checkDestination('https://nope.example.test/', resolveTo(), production))).toBe('no_address');
    });

    it('resolves again at every call: a name that is public now and private at the next attempt is refused then', async () => {
      // DNS rebinding: the first answer is public, the second is the metadata service.
      const answers = [['93.184.216.34'], ['169.254.169.254'], ['93.184.216.34']];
      const resolve = vi.fn<Resolver>(async () => answers.shift() ?? []);
      expect(await refusal(checkDestination('https://rebind.example.test/', resolve, production))).toBeNull();
      expect(await refusal(checkDestination('https://rebind.example.test/', resolve, production))).toBe(
        'address_not_allowed',
      );
      expect(await refusal(checkDestination('https://rebind.example.test/', resolve, production))).toBeNull();
      expect(resolve).toHaveBeenCalledTimes(3);
    });

    it('stops waiting for a resolver that hangs when the attempt times out', async () => {
      const hang: Resolver = () => new Promise(() => {});
      await expect(
        checkDestination('https://slow.example.test/', hang, production, AbortSignal.timeout(20)),
      ).rejects.not.toBeInstanceOf(UnsafeDestinationError);
    });
  });

  describe('development', () => {
    const development = { production: false, allowLoopback: true };

    it('allows http and https to loopback, by name or by address', async () => {
      expect(
        (await checkDestination('http://localhost:8080/x', resolveTo('127.0.0.1', '::1'), development)).addresses,
      ).toEqual(['127.0.0.1', '::1']);
      expect((await checkDestination('http://127.0.0.1:9/', resolveTo(), development)).addresses).toEqual([
        '127.0.0.1',
      ]);
      expect((await checkDestination('https://[::1]/', resolveTo(), development)).addresses).toEqual(['::1']);
    });

    it('still refuses every other class, and plain http to a public address', async () => {
      expect(await refusal(checkDestination('http://10.0.0.1/', resolveTo(), development))).toBe('address_not_allowed');
      expect(await refusal(checkDestination('https://169.254.169.254/', resolveTo(), development))).toBe(
        'address_not_allowed',
      );
      expect(
        await refusal(checkDestination('http://hooks.example.test/', resolveTo('93.184.216.34'), development)),
      ).toBe('scheme_not_allowed');
      // A name that points at loopback and at something else is not loopback.
      expect(
        await refusal(checkDestination('http://localhost/', resolveTo('127.0.0.1', '10.0.0.1'), development)),
      ).toBe('address_not_allowed');
    });

    it('never allows loopback in production, whatever the option says', async () => {
      const forced = { production: true, allowLoopback: true };
      expect(await refusal(checkDestination('https://127.0.0.1/', resolveTo(), forced))).toBe('address_not_allowed');
      expect(await refusal(checkDestination('https://localhost/', resolveTo('127.0.0.1'), forced))).toBe(
        'host_not_allowed',
      );
      expect(await refusal(checkDestination('http://127.0.0.1/', resolveTo(), forced))).toBe('address_not_allowed');
    });
  });
});

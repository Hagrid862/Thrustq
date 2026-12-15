import { Logger } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MailDeliveryError, type MailMessage } from './mail-transport.js';
import { ResendMailTransport } from './resend.transport.js';

const message: MailMessage = {
  from: 'Thrustq <no-reply@mail.example.com>',
  to: 'person@example.test',
  subject: 'Sign in to Thrustq',
  text: 'https://app.example.com/confirm?token=secret-token 123456',
  html: '<p>123456</p>',
};

const answer = (status: number, body: unknown) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });

describe('ResendMailTransport', () => {
  // Nothing in these tests reaches the network.
  const fetchMock = vi.fn<typeof fetch>();
  const transport = new ResendMailTransport('fake-api-key');
  const send = () => transport.send(message);
  const failure = () =>
    send().then(
      () => expect.fail('the email was accepted'),
      (error: unknown) => {
        expect(error).toBeInstanceOf(MailDeliveryError);
        return error as MailDeliveryError;
      },
    );

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    fetchMock.mockReset();
  });

  it('passes extra headers, such as List-Unsubscribe, to Resend', async () => {
    fetchMock.mockResolvedValue(answer(200, { id: '49a3999c-0ce1-4ea6-ab68-afcd6dc2e794' }));
    const headers = {
      'List-Unsubscribe': '<https://app.example.com/u?token=t>',
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    };

    await transport.send({ ...message, headers });

    const [, init] = fetchMock.mock.calls[0] ?? [];
    expect(JSON.parse(init?.body as string)).toMatchObject({ headers });
  });

  it('sends no headers field when there are none', async () => {
    fetchMock.mockResolvedValue(answer(200, { id: '49a3999c-0ce1-4ea6-ab68-afcd6dc2e794' }));
    await send();
    const [, init] = fetchMock.mock.calls[0] ?? [];
    expect(JSON.parse(init?.body as string)).not.toHaveProperty('headers');
  });

  it('sends one request in the shape Resend documents', async () => {
    fetchMock.mockResolvedValue(answer(200, { id: '49a3999c-0ce1-4ea6-ab68-afcd6dc2e794' }));

    await send();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe('https://api.resend.com/emails');
    expect(init?.method).toBe('POST');
    expect(init?.headers).toEqual({
      authorization: 'Bearer fake-api-key',
      'content-type': 'application/json',
      'user-agent': 'thrustq-api',
    });
    expect(init?.redirect).toBe('error');
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(init?.body as string)).toEqual({
      from: message.from,
      to: [message.to],
      subject: message.subject,
      text: message.text,
      html: message.html,
    });
    expect(Logger.prototype.log).toHaveBeenCalledWith({
      message: 'Email accepted by Resend',
      emailId: '49a3999c-0ce1-4ea6-ab68-afcd6dc2e794',
    });
  });

  it('reports a refusal with the status and the error name only', async () => {
    fetchMock.mockResolvedValue(
      answer(403, { statusCode: 403, name: 'validation_error', message: `Cannot send to ${message.to}` }),
    );

    expect((await failure()).message).toBe('Resend refused the email: HTTP 403 validation_error');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a body that is not JSON', '<html>Bad gateway</html>'],
    ['no name', { message: 'secret-token' }],
    ['a name that is free text', { name: 'secret-token 123456' }],
    ['null', null],
  ])('reports a refusal with %s by its status', async (_, body) => {
    fetchMock.mockResolvedValue(answer(502, body));

    expect((await failure()).message).toBe('Resend refused the email: HTTP 502');
  });

  it('reports a network failure without the underlying error, which could quote the request', async () => {
    fetchMock.mockRejectedValue(new TypeError('fetch failed: secret-token'));

    const error = await failure();
    expect(error.message).toBe('Resend could not be reached');
    expect(error.cause).toBeUndefined();
  });

  it('reports a timeout', async () => {
    fetchMock.mockRejectedValue(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));

    expect((await failure()).message).toBe('Resend did not answer in time');
  });

  it('accepts a success whose body it cannot read', async () => {
    fetchMock.mockResolvedValue(answer(200, 'ok'));

    await expect(send()).resolves.toBeUndefined();
  });
});

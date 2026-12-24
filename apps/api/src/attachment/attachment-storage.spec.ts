import { describe, expect, it } from 'vitest';
import { S3FileStore } from './attachment-storage.js';

const settings = {
  endpoint: 'https://account.r2.example.test/',
  bucket: 'thrustq-files',
  region: 'auto',
  accessKeyId: 'AKIDEXAMPLE',
  secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
};

const store = (answer: () => Response) => {
  const sent: Request[] = [];
  return {
    sent,
    files: new S3FileStore(settings, async (request) => {
      sent.push(request);
      return answer();
    }),
  };
};

describe('S3FileStore', () => {
  const id = '0193f500-0000-7000-8000-000000000001';

  it('signs each request and names a file by its id only', async () => {
    const { files, sent } = store(() => new Response('bytes'));
    await files.put(id, Buffer.from('bytes'));
    expect((await files.get(id))?.toString()).toBe('bytes');
    await files.delete(id);

    expect(sent.map((request) => request.method)).toEqual(['PUT', 'GET', 'DELETE']);
    for (const request of sent) {
      expect(request.url).toBe(`https://account.r2.example.test/thrustq-files/attachments/${id}`);
      expect(request.headers.get('authorization')).toMatch(
        /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/\d{8}\/auto\/s3\/aws4_request, SignedHeaders=[a-z0-9;-]+, Signature=[0-9a-f]{64}$/,
      );
      expect(request.redirect).toBe('error');
    }
    expect(await sent[0]?.text()).toBe('bytes');
  });

  it('takes a missing file as nothing, and any other refusal as a failure', async () => {
    const missing = store(() => new Response('', { status: 404 })).files;
    expect(await missing.get(id)).toBeNull();
    await expect(missing.delete(id)).resolves.toBeUndefined();

    const refused = store(() => new Response('<Error><BucketName>secret</BucketName></Error>', { status: 403 })).files;
    await expect(refused.put(id, Buffer.from('x'))).rejects.toThrow('The bucket answered 403 to storing a file');
    await expect(refused.get(id)).rejects.toThrow(/403/);
    await expect(refused.delete(id)).rejects.toThrow(/403/);
  });
});

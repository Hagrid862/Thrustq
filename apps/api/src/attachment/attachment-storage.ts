import { Inject, Injectable } from '@nestjs/common';
import { AwsClient } from 'aws4fetch';
import { eq } from 'drizzle-orm';
import { CONFIG, type Config } from '../config/config.js';
import { Database, type Db } from '../database/database.js';
import { type AttachmentStorageKind, attachmentBlob } from '../database/schema.js';

/** Where the bytes of attached files are kept (#701), each under its attachment's id. */
export interface FileStore {
  put(id: string, data: Buffer): Promise<void>;
  /** `null` when there is nothing under the id. */
  get(id: string): Promise<Buffer | null>;
  /** Nothing under the id is not an error. */
  delete(id: string): Promise<void>;
}

/** The default: the bytes are rows of `attachment_blob`, so they are in the database's backups. */
export class DatabaseFileStore implements FileStore {
  constructor(private readonly db: () => Db) {}

  async put(id: string, data: Buffer): Promise<void> {
    await this.db().insert(attachmentBlob).values({ id, data });
  }

  async get(id: string): Promise<Buffer | null> {
    const [row] = await this.db()
      .select({ data: attachmentBlob.data })
      .from(attachmentBlob)
      .where(eq(attachmentBlob.id, id));
    return row?.data ?? null;
  }

  async delete(id: string): Promise<void> {
    await this.db().delete(attachmentBlob).where(eq(attachmentBlob.id, id));
  }
}

export interface S3Settings {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

/** How long one request to the bucket may take. The web's proxy gives up on the API after 30 s. */
const S3_TIMEOUT_MS = 20_000;

/**
 * An S3-compatible bucket (AWS S3, Cloudflare R2, MinIO), addressed path-style. The bucket stays private: the bytes are
 * only ever read through the API, which checks who asks. What the bucket is told about a file is its id and no more.
 */
export class S3FileStore implements FileStore {
  private readonly client: AwsClient;
  private readonly base: string;

  constructor(
    settings: S3Settings,
    private readonly send: (request: Request) => Promise<Response> = (request) => fetch(request),
  ) {
    const { accessKeyId, secretAccessKey, region } = settings;
    this.client = new AwsClient({ accessKeyId, secretAccessKey, region, service: 's3' });
    this.base = `${settings.endpoint.replace(/\/+$/, '')}/${settings.bucket}`;
  }

  private async request(method: 'PUT' | 'GET' | 'DELETE', id: string, body?: Buffer): Promise<Response> {
    const signed = await this.client.sign(`${this.base}/attachments/${encodeURIComponent(id)}`, {
      method,
      // A copy with an `ArrayBuffer` of its own, which is what a request body takes.
      ...(body && { body: new Uint8Array(body), headers: { 'content-type': 'application/octet-stream' } }),
    });
    return this.send(new Request(signed, { signal: AbortSignal.timeout(S3_TIMEOUT_MS), redirect: 'error' }));
  }

  /** The bucket's answer, when it is not the one asked for. Its body may name the bucket, so only the status is said. */
  private async fail(action: string, response: Response): Promise<never> {
    await response.body?.cancel();
    throw new Error(`The bucket answered ${response.status} to ${action}`);
  }

  async put(id: string, data: Buffer): Promise<void> {
    const response = await this.request('PUT', id, data);
    if (!response.ok) await this.fail('storing a file', response);
    await response.body?.cancel();
  }

  async get(id: string): Promise<Buffer | null> {
    const response = await this.request('GET', id);
    if (response.status === 404) {
      await response.body?.cancel();
      return null;
    }
    if (!response.ok) await this.fail('reading a file', response);
    return Buffer.from(await response.arrayBuffer());
  }

  async delete(id: string): Promise<void> {
    const response = await this.request('DELETE', id);
    if (!response.ok && response.status !== 404) await this.fail('deleting a file', response);
    await response.body?.cancel();
  }
}

/** The bucket of the configuration, or `null` when there is none. */
export function s3Settings(config: Config): S3Settings | null {
  const { S3_ENDPOINT, S3_BUCKET, S3_REGION, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY } = config;
  if (!S3_ENDPOINT || !S3_BUCKET || !S3_ACCESS_KEY_ID || !S3_SECRET_ACCESS_KEY) return null;
  return {
    endpoint: S3_ENDPOINT,
    bucket: S3_BUCKET,
    region: S3_REGION ?? 'auto',
    accessKeyId: S3_ACCESS_KEY_ID,
    secretAccessKey: S3_SECRET_ACCESS_KEY,
  };
}

/**
 * The stores there are. New files go to `current`: the bucket when one is configured, else the database. A file is
 * read from where its row says it is, so files stored before a bucket was set up stay readable.
 */
@Injectable()
export class AttachmentStorage {
  readonly current: AttachmentStorageKind;
  private readonly database: FileStore;
  private readonly bucket: FileStore | null;

  constructor(database: Database, @Inject(CONFIG) config: Config) {
    this.database = new DatabaseFileStore(() => database.db);
    const settings = s3Settings(config);
    this.bucket = settings && new S3FileStore(settings);
    this.current = this.bucket ? 's3' : 'database';
  }

  /** `null` for the bucket when none is configured (any more). */
  find(kind: AttachmentStorageKind): FileStore | null {
    return kind === 'database' ? this.database : this.bucket;
  }

  store(kind: AttachmentStorageKind): FileStore {
    const store = this.find(kind);
    if (!store) throw new Error('A file is in the bucket, and no bucket is configured');
    return store;
  }
}

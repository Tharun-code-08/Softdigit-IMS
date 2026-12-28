import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { AttachmentStorage } from './attachment-storage';

const config = (values: Record<string, string>) =>
  ({ get: (key: string, fallback?: string) => values[key] ?? fallback }) as unknown as ConfigService;

const KEY = 'tenant-11111111-1111-1111-1111-111111111111/attachments/a/b';

describe('AttachmentStorage', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'attachments-'));
  });
  afterEach(async () => {
    jest.restoreAllMocks();
    await fs.rm(dir, { recursive: true, force: true });
  });

  const local = () => new AttachmentStorage(config({ ATTACHMENTS_DIR: dir }));

  it('writes, reads, lists and removes a file', async () => {
    const storage = local();
    await storage.put(KEY, Buffer.from('hello'), 'text/plain');
    expect((await storage.read(KEY)).toString()).toBe('hello');
    expect(await storage.list()).toEqual({ keys: [KEY], nextCursor: undefined });
    await storage.remove(KEY);
    await storage.remove(KEY);
    expect(await storage.list()).toEqual({ keys: [], nextCursor: undefined });
  });

  it('lists in pages', async () => {
    const storage = local();
    await storage.put(`${KEY}-1`, Buffer.from('1'), 'text/plain');
    await storage.put(`${KEY}-2`, Buffer.from('2'), 'text/plain');
    const first = await storage.list(undefined, 1);
    expect(first).toEqual({ keys: [`${KEY}-1`], nextCursor: `${KEY}-1` });
    expect(await storage.list(first.nextCursor, 1)).toEqual({ keys: [`${KEY}-2`], nextCursor: undefined });
  });

  it('inspects size and checksum, and answers null when missing', async () => {
    const storage = local();
    expect(await storage.inspect(KEY)).toBeNull();
    await storage.put(KEY, Buffer.from('hello'), 'text/plain');
    expect(await storage.inspect(KEY)).toEqual({ bytes: 5, checksum: createHash('sha256').update('hello').digest('hex') });
  });

  it.each(['../outside', 'tenant-x/../../outside', '/etc/passwd', 'tenant-x\\outside', ''])('refuses the key %j', async (key) => {
    await expect(local().put(key, Buffer.from('x'), 'text/plain')).rejects.toThrow('Invalid attachment key');
  });

  it('tells its backends apart', () => {
    const s3 = new AttachmentStorage(config({ ATTACHMENTS_STORAGE: 's3', ATTACHMENTS_S3_BUCKET: 'files', AWS_REGION: 'ap-south-1' }));
    expect(local().kind()).toMatch(/^assets_[0-9a-f]{64}$/);
    expect(s3.kind()).not.toBe(local().kind());
  });

  it('is not set up in production until a backend is chosen', () => {
    expect(local().configured()).toBe(true);
    expect(new AttachmentStorage(config({ NODE_ENV: 'production' })).configured()).toBe(false);
    expect(new AttachmentStorage(config({ NODE_ENV: 'production', ATTACHMENTS_STORAGE: 'local' })).configured()).toBe(true);
    expect(new AttachmentStorage(config({ NODE_ENV: 'production', ATTACHMENTS_STORAGE: 's3' })).configured()).toBe(true);
  });

  it('sends s3 files to its own bucket', async () => {
    const send = jest.spyOn(S3Client.prototype, 'send').mockImplementation((async (command: unknown) =>
      command instanceof GetObjectCommand ? { Body: { transformToByteArray: async () => Uint8Array.from([104, 105]) } } : {}) as never);
    const storage = new AttachmentStorage(config({ ATTACHMENTS_STORAGE: 's3', ATTACHMENTS_S3_BUCKET: 'files', AWS_REGION: 'ap-south-1' }));
    await storage.put(KEY, Buffer.from('hi'), 'text/plain');
    expect((await storage.read(KEY)).toString()).toBe('hi');
    await storage.remove(KEY);
    const sent = send.mock.calls.map(([command]) => command as unknown as { constructor: unknown; input: { Bucket: string; Key: string } });
    expect(sent.map((c) => c.constructor)).toEqual([PutObjectCommand, GetObjectCommand, DeleteObjectCommand]);
    expect(sent.every((c) => c.input.Bucket === 'files' && c.input.Key === KEY)).toBe(true);
  });
});

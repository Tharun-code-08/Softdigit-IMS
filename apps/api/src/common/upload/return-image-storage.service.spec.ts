import { ConfigService } from '@nestjs/config';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import sharp from 'sharp';
import { ReturnImageStorageService } from './return-image-storage.service';

const picture = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#204080' } });
/** Red on the left, blue on the right, 40 by 20. */
const twoColours = () => picture(40, 20).composite([{ input: { create: { width: 20, height: 20, channels: 3, background: '#ff0000' } }, left: 0, top: 0 }, { input: { create: { width: 20, height: 20, channels: 3, background: '#0000ff' } }, left: 20, top: 0 }]);

function file(buffer: Buffer, mimetype: string): Express.Multer.File {
  return { originalname: 'damage', mimetype, buffer, size: buffer.length } as Express.Multer.File;
}

describe('ReturnImageStorageService', () => {
  let dir: string;
  let svc: ReturnImageStorageService;
  const store = jest.fn(async (_company: string, _kind: string, _key: string, _bytes: Buffer, write: () => Promise<unknown>) => {
    await write();
  });

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'return-store-'));
    svc = new ReturnImageStorageService({ get: () => dir } as unknown as ConfigService, { store } as never);
    store.mockClear();
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('keeps a JPEG with EXIF as an upright JPEG without it', async () => {
    const taken = await twoColours()
      .jpeg()
      .withExif({ IFD0: { Make: 'TestCamera' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '13/1 4/1 57/1' } })
      .withMetadata({ orientation: 6 })
      .toBuffer();
    expect(await sharp(taken).metadata()).toMatchObject({ width: 40, height: 20, orientation: 6, exif: expect.any(Buffer) });

    const stored = await svc.store('ret-1', file(taken, 'image/jpeg'), 'company-1');

    expect(stored.filePath).toMatch(/\.jpg$/);
    expect(stored.mimeType).toBe('image/jpeg');
    const kept = await svc.read(stored.filePath);
    const after = await sharp(kept).metadata();
    expect(after).toMatchObject({ format: 'jpeg', width: 20, height: 40 });
    expect(after.exif).toBeUndefined();
    expect(after.orientation).toBeUndefined();
    expect(kept.toString('latin1')).not.toContain('TestCamera');
    // Turned to the right: what was on the left is on top.
    const { data } = await sharp(kept).raw().toBuffer({ resolveWithObject: true });
    const [red, , blue] = data;
    expect(red).toBeGreaterThan(200);
    expect(blue).toBeLessThan(60);
    // The accounting store is given the bytes that were written.
    expect(store.mock.calls[0]![3].equals(kept)).toBe(true);
  });

  it.each(['png', 'webp'] as const)('keeps a %s in its format, without its EXIF', async (format) => {
    const taken = await picture(4, 2).toFormat(format).withExif({ IFD0: { Make: 'TestCamera' } }).toBuffer();
    if (format === 'webp') expect((await sharp(taken).metadata()).exif).toBeDefined();

    const stored = await svc.store('ret-1', file(taken, `image/${format}`), 'company-1');

    const after = await sharp(await svc.read(stored.filePath)).metadata();
    expect(after).toMatchObject({ format, width: 4, height: 2 });
    expect(after.exif).toBeUndefined();
  });

  it('refuses a file that starts like a picture and cannot be decoded', async () => {
    const broken = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('rest')]);

    await expect(svc.store('ret-1', file(broken, 'image/png'), 'company-1')).rejects.toThrow('Return image could not be decoded as an image');

    expect(store).not.toHaveBeenCalled();
    expect(await fs.readdir(dir)).toHaveLength(0);
  });
});

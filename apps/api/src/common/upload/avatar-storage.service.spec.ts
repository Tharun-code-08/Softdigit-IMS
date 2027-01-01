import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import sharp from 'sharp';
import { AvatarStorageService } from './avatar-storage.service';

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const picture = (format: 'png' | 'jpeg' | 'webp') =>
  sharp({ create: { width: 4, height: 4, channels: 3, background: '#204080' } }).toFormat(format);

function configWith(dir: string): ConfigService {
  return {
    get: (key: string, def?: string) => (key === 'UPLOAD_STORAGE_DIR' ? dir : def),
  } as unknown as ConfigService;
}

function file(buffer: Buffer, mimetype: string): Express.Multer.File {
  return {
    fieldname: 'avatar',
    originalname: 'avatar',
    encoding: '7bit',
    mimetype,
    buffer,
    size: buffer.length,
    destination: '',
    filename: '',
    path: '',
    stream: undefined as never,
  } as unknown as Express.Multer.File;
}

describe('AvatarStorageService', () => {
  let dir: string;
  let svc: AvatarStorageService;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'avatar-store-'));
    svc = new AvatarStorageService(configWith(dir));
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('writes a PNG file under <dir>/avatars and returns a public URL', async () => {
    const url = await svc.store('user-1', file(await picture('png').toBuffer(), 'image/png'));
    expect(url).toMatch(/^\/uploads\/avatars\/user-1-\d+-[0-9a-f-]{36}\.png$/);
    const written = await fs.readdir(path.join(dir, 'avatars'));
    expect(written).toHaveLength(1);
  });

  it('accepts JPEG with image/jpeg mime', async () => {
    const url = await svc.store('user-1', file(await picture('jpeg').toBuffer(), 'image/jpeg'));
    expect(url).toMatch(/\.jpg$/);
  });

  it('stores a photo without its EXIF', async () => {
    const taken = await picture('jpeg').withExif({ IFD0: { Make: 'TestCamera' } }).toBuffer();
    expect((await sharp(taken).metadata()).exif).toBeDefined();
    const url = await svc.store('user-1', file(taken, 'image/jpeg'));
    const kept = await sharp(await fs.readFile(path.join(dir, 'avatars', path.basename(url)))).metadata();
    expect(kept.format).toBe('jpeg');
    expect(kept.exif).toBeUndefined();
  });

  it('rejects a file that starts like a picture and cannot be decoded', async () => {
    const broken = Buffer.concat([PNG_SIG, Buffer.from('rest')]);
    await expect(svc.store('user-1', file(broken, 'image/png'))).rejects.toThrow('Avatar could not be decoded as an image');
    expect(await fs.readdir(dir)).toHaveLength(0);
  });

  it('rejects empty buffer', async () => {
    await expect(svc.store('user-1', file(Buffer.alloc(0), 'image/png'))).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('rejects MIME/byte mismatch (PDF disguised as PNG)', async () => {
    const fake = Buffer.from('%PDF-1.7\n');
    await expect(svc.store('user-1', file(fake, 'image/png'))).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('rejects unsupported MIME', async () => {
    await expect(
      svc.store('user-1', file(await picture('png').toBuffer(), 'image/gif')),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('accepts WebP', async () => {
    const url = await svc.store('user-1', file(await picture('webp').toBuffer(), 'image/webp'));
    expect(url).toMatch(/\.webp$/);
  });
});

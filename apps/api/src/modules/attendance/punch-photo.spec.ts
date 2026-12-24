import { randomBytes, randomUUID } from 'node:crypto';
import type { HttpException } from '@nestjs/common';
import sharp from 'sharp';
import { drawAgain, isFaultOfPhoto, keptSince, openPhoto, sealPhoto } from './punch-photo';

const refusal = (work: Promise<unknown>) => work.then(() => 'done', (error: HttpException) => (error.getResponse() as { code: string }).code);
const picture = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#204080' } });
/** Red on the left, blue on the right, 40 by 20. */
const twoColours = () => picture(40, 20).composite([{ input: { create: { width: 20, height: 20, channels: 3, background: '#ff0000' } }, left: 0, top: 0 }, { input: { create: { width: 20, height: 20, channels: 3, background: '#0000ff' } }, left: 20, top: 0 }]);

describe('the photo of a check-in, drawn again', () => {
  it('is upright and holds nothing the camera wrote beside the picture', async () => {
    const taken = await twoColours().jpeg().withExif({ IFD0: { Make: 'SecretCamera', ImageDescription: 'SecretWords' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '13/1 4/1 57/1' } }).withMetadata({ orientation: 6 }).toBuffer();
    const before = await sharp(taken).metadata();
    expect(before).toMatchObject({ width: 40, height: 20, orientation: 6, exif: expect.any(Buffer) });
    // Something behind the end of the picture.
    const drawn = await drawAgain(Buffer.concat([taken, Buffer.from('<script>SecretTail</script>')]));

    const after = await sharp(drawn).metadata();
    expect(after).toMatchObject({ format: 'jpeg', width: 20, height: 40 });
    for (const field of ['exif', 'icc', 'iptc', 'xmp', 'orientation', 'comments'] as const) expect(after[field]).toBeUndefined();
    expect(drawn.toString('latin1')).not.toMatch(/Secret|Exif/);
    // Turned to the right: what was on the left is on top.
    const { data } = await sharp(drawn).raw().toBuffer({ resolveWithObject: true });
    const [red, , blue] = data;
    expect(red).toBeGreaterThan(200);
    expect(blue).toBeLessThan(60);
  });

  it('takes grey and progressive ones, and one that a program only warns about', async () => {
    const plain = await picture(200, 100).jpeg().toBuffer();
    // Bytes that do not belong there, behind the first segment.
    const at = 4 + plain.readUInt16BE(4);
    const warned = Buffer.concat([plain.subarray(0, at), Buffer.from([1, 2, 3, 4]), plain.subarray(at)]);
    await expect(sharp(warned, { failOn: 'warning' }).toBuffer()).rejects.toThrow(/extraneous/);
    const taken = [await picture(20, 20).greyscale().jpeg().toBuffer(), await picture(20, 20).jpeg({ progressive: true }).toBuffer(), await picture(4000, 3000).jpeg().toBuffer(), warned];
    for (const photo of taken) expect((await sharp(await drawAgain(photo)).metadata()).format).toBe('jpeg');
  });

  it('BAD_PHOTO: anything else', async () => {
    const noisy = await sharp(randomBytes(300 * 300 * 3), { raw: { width: 300, height: 300, channels: 3 } }).jpeg().toBuffer();
    const bad = {
      empty: Buffer.alloc(0), text: Buffer.from('not a picture'), 'only the first bytes': noisy.subarray(0, 20), 'cut in the middle': noisy.subarray(0, noisy.length / 2),
      png: await picture(20, 20).png().toBuffer(), webp: await picture(20, 20).webp().toBuffer(), svg: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="5" height="5"/>'),
      'damaged png': (await picture(20, 20).png().toBuffer()).subarray(0, 20), 'damaged webp': (await picture(20, 20).webp().toBuffer()).subarray(0, 20),
      huge: await picture(5001, 5000).jpeg({ quality: 1 }).toBuffer(),
    };
    expect(bad.huge.length).toBeLessThan(1_048_576);
    for (const [name, photo] of Object.entries(bad)) expect([name, await refusal(drawAgain(photo))]).toEqual([name, 'BAD_PHOTO']);
  });

  it('takes what the cameras of phones make, and keeps a large one smaller', async () => {
    const drawn = await drawAgain(await picture(4656, 3496).jpeg().withMetadata({ orientation: 6 }).toBuffer());
    expect(await sharp(drawn).metadata()).toMatchObject({ width: 1538, height: 2048 });
    expect(await sharp(await drawAgain(await picture(720, 480).jpeg().toBuffer())).metadata()).toMatchObject({ width: 720, height: 480 });
  });

  it('a server that is short of something is no fault of the photo', () => {
    // The words of the picture library.
    for (const fault of [
      'VipsJpeg: Insufficient memory (case 4)', 'Input buffer has corrupt header: VipsJpeg: Insufficient memory (case 4)\nVipsJpeg: Insufficient memory (case 4)', 'VipsJpeg: Failed to create temporary file x',
      'vips_tracked: out of memory --- size == 48MB', 'unable to create thread', 'Error creating thread: Resource temporarily unavailable', 'std::bad_alloc', 'something new',
      'VipsJpeg: premature end of JPEG image\nvips_tracked: out of memory --- size == 48MB',
    ]) expect([fault, isFaultOfPhoto(fault)]).toEqual([fault, false]);
    for (const fault of [
      'Input buffer contains unsupported image format', 'Input image exceeds pixel limit', 'Input buffer has corrupt header: VipsJpeg: Bogus marker length\nVipsJpeg: Bogus marker length',
      "VipsIcc: 'size' field in header seems incorrect.\nVipsJpeg: premature end of JPEG image\njpegload_buffer: load error",
    ]) expect([fault, isFaultOfPhoto(fault)]).toEqual([fault, true]);
  });
});

describe('the photo as it is stored', () => {
  const saved = { keys: process.env.SECRET_VAULT_KEYS, active: process.env.SECRET_VAULT_ACTIVE_KEY };
  beforeAll(() => {
    process.env.SECRET_VAULT_KEYS = `k1:${randomBytes(32).toString('base64')}`;
    delete process.env.SECRET_VAULT_ACTIVE_KEY;
  });
  afterAll(() => {
    for (const [name, value] of [['SECRET_VAULT_KEYS', saved.keys], ['SECRET_VAULT_ACTIVE_KEY', saved.active]] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it('opens only with its own key, for its own company and photo', () => {
    const [companyId, id, photo] = [randomUUID(), randomUUID(), randomBytes(5000)];
    const { file, key } = sealPhoto(companyId, id, photo);
    expect(file.includes(photo.subarray(0, 16))).toBe(false);
    expect(openPhoto(file, { id, companyId, ...key })).toEqual(photo);
    expect(() => openPhoto(file, { id: randomUUID(), companyId, ...key })).toThrow();
    expect(() => openPhoto(file, { id, companyId: randomUUID(), ...key })).toThrow();
    expect(() => openPhoto(sealPhoto(companyId, id, photo).file, { id, companyId, ...key })).toThrow();
    const changed = Buffer.from(file);
    changed[100] ^= 1;
    expect(() => openPhoto(changed, { id, companyId, ...key })).toThrow();
  });
});

it('is kept for 6 whole months', () => {
  expect(keptSince(new Date('2026-12-24T03:28:08.500Z'))).toEqual(new Date('2026-06-24T03:28:08.500Z'));
  // February has no 31st: never less than 6 months.
  expect(keptSince(new Date('2026-08-31T10:00:00Z'))).toEqual(new Date('2026-02-28T10:00:00Z'));
  expect(keptSince(new Date('2027-03-01T10:00:00Z'))).toEqual(new Date('2026-09-01T10:00:00Z'));
});

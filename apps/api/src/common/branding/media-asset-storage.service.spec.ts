import sharp from 'sharp';
import { MediaAssetType } from '@prisma/client';
import { MediaAssetStorageService } from './media-asset-storage.service';

const COMPANY = '00000000-0000-4000-8000-000000000001';

async function png(): Promise<Buffer> {
  return sharp({ create: { width: 900, height: 600, channels: 3, background: { r: 20, g: 90, b: 160 } } }).png().toBuffer();
}

function file(buffer: Buffer, size = buffer.length): Express.Multer.File {
  return { buffer, size, mimetype: 'image/png', originalname: 'logo.png' } as Express.Multer.File;
}

describe('MediaAssetStorageService: company logos', () => {
  const writeBuffer = jest.fn(async () => ({ assetKey: 'k', bytes: 1, url: '/uploads/k' }));
  const service = new MediaAssetStorageService({ writeBuffer } as never);

  beforeEach(() => writeBuffer.mockClear());

  it('takes a 3 MB phone photo (the page allows up to 5 MB) and stores it shrunk, under the public company-logo folder', async () => {
    const stored = await service.storeAsset({ file: file(await png(), 3 * 1024 * 1024), type: MediaAssetType.LOGO, scope: { companyId: COMPANY } });
    expect(stored.assetKey).toMatch(new RegExp(`^company-logo/${COMPANY}/logo-.+-original\\.png$`));
    expect(writeBuffer).toHaveBeenCalledTimes(3);
    const meta = await sharp((writeBuffer.mock.calls[0] as unknown as [string, Buffer])[1]).metadata();
    expect(Math.max(meta.width ?? 0, meta.height ?? 0)).toBeLessThanOrEqual(512);
  });

  it('refuses a logo over 5 MB with a plain message', async () => {
    await expect(service.storeAsset({ file: file(await png(), 6 * 1024 * 1024), type: MediaAssetType.LOGO, scope: { companyId: COMPANY } })).rejects.toThrow('The logo must be 5 MB or smaller');
    expect(writeBuffer).not.toHaveBeenCalled();
  });
});

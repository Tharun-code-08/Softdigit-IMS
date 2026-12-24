import type { HttpException } from '@nestjs/common';
import sharp from 'sharp';
import * as pictures from '../../common/private-files/pictures';
import { downloadName, keptOf, typeOf } from './document-file';

const refusal = (work: () => unknown) => {
  try {
    return work();
  } catch (error) {
    const { code, message, details } = (error as HttpException).getResponse() as { code: string; message: string; details: { field: string } };
    return `${code} ${details.field}: ${message}`;
  }
};
const refused = (work: Promise<unknown>) => work.then(() => 'done', (error) => refusal(() => { throw error; }));
const picture = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#204080' } });

describe('the file of a document', () => {
  it('is what its first bytes say', async () => {
    expect(typeOf(Buffer.from('%PDF-1.7\n'))).toBe('PDF');
    expect(typeOf(await picture(9, 9).jpeg().toBuffer())).toBe('JPEG');
    expect(typeOf(await picture(9, 9).png().toBuffer())).toBe('PNG');
    const others = [Buffer.alloc(0), Buffer.from('%PDF'), Buffer.from('\n%PDF-1.7'), Buffer.from('GIF89a'), Buffer.from('MZ'), await picture(9, 9).webp().toBuffer(), Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>')];
    for (const other of others) expect(refusal(() => typeOf(other))).toBe('BAD_DOCUMENT file: Choose a PDF, JPEG or PNG file.');
  });

  it('a picture is kept upright, at most 2,500 pixels long, and without what stood beside it', async () => {
    const scan = await picture(4000, 3000).jpeg().withExif({ IFD0: { Make: 'SecretCamera' } }).withMetadata({ orientation: 6 }).toBuffer();
    const kept = await keptOf(Buffer.concat([scan, Buffer.from('SecretTail')]), 'JPEG');
    expect(await sharp(kept).metadata()).toMatchObject({ format: 'jpeg', width: 1875, height: 2500 });
    expect(kept.toString('latin1')).not.toContain('Secret');
    const drawing = await keptOf(await picture(300, 200).png().withExif({ IFD0: { Make: 'SecretCamera' } }).toBuffer(), 'PNG');
    expect(await sharp(drawing).metadata()).toMatchObject({ format: 'png', width: 300, height: 200 });
    expect(drawing.toString('latin1')).not.toContain('Secret');
  });

  it('a PDF stays as it came; one with a password is refused, wherever the entry stands', async () => {
    const pdf = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Info(about /Encryption)>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF');
    expect(await keptOf(pdf, 'PDF')).toBe(pdf);
    for (const entry of ['/Encrypt 5 0 R', '/Encrypt\n12 0 R', '/Encrypt<</Filter/Standard>>']) {
      expect(await refused(keptOf(Buffer.from(`%PDF-1.7\ntrailer<</Root 1 0 R${entry}>>\n%%EOF`), 'PDF'))).toBe('BAD_DOCUMENT file: This PDF is protected with a password. Save it without one and choose it again.');
    }
  });

  it('a server that is short of something is no fault of the file', async () => {
    jest.spyOn(pictures, 'redraw').mockRejectedValueOnce(new Error('vips_tracked: out of memory --- size == 48MB'));
    await expect(keptOf(await picture(9, 9).jpeg().toBuffer(), 'JPEG')).rejects.toThrow('out of memory');
  });

  it('is saved under a name that says only what it is', () => {
    expect([downloadName('ID_PROOF', 'JPEG'), downloadName('BANK_YES_SIGNED', 'PDF'), downloadName('OTHER', 'PNG')]).toEqual(['id-proof.jpg', 'bank-yes-signed.pdf', 'other.png']);
  });
});

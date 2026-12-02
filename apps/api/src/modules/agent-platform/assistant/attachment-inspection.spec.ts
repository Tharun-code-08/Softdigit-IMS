import { BadRequestException } from '@nestjs/common';
import { inspectDocument, isSpreadsheet, MAX_IMAGE_BYTES } from './attachment-inspection';

const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(20)]);
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20)]);
const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.alloc(10)]);
const pdf = Buffer.from('%PDF-1.7\n1 0 obj\n');
const file = (originalname: string, buffer: Buffer) => ({ originalname, buffer, size: buffer.length });

describe('inspectDocument (AI-3)', () => {
  it('reads the real type from the bytes and returns base64', () => {
    expect(inspectDocument(file('bill.JPG', jpeg))).toEqual({ kind: 'image', mediaType: 'image/jpeg', data: jpeg.toString('base64'), name: 'bill.JPG' });
    expect(inspectDocument(file('list.png', png)).mediaType).toBe('image/png');
    expect(inspectDocument(file('scan.webp', webp)).mediaType).toBe('image/webp');
    expect(inspectDocument(file('invoice (2).pdf', pdf))).toMatchObject({ kind: 'pdf', mediaType: 'application/pdf', name: 'invoice _2_.pdf' });
  });

  it('refuses a renamed file, unknown bytes, and a photo over 5 MB', () => {
    expect(() => inspectDocument(file('bill.pdf', png))).toThrow(BadRequestException);
    expect(() => inspectDocument(file('bill.jpg', pdf))).toThrow(BadRequestException);
    expect(() => inspectDocument(file('bill.jpg', Buffer.from('<script>alert(1)</script>')))).toThrow(/not the photo or PDF/);
    expect(() => inspectDocument(file('big.jpg', Buffer.concat([jpeg, Buffer.alloc(MAX_IMAGE_BYTES)])))).toThrow(/up to 5 MB/);
  });

  it('tells spreadsheets apart', () => {
    expect(isSpreadsheet('items.XLSX')).toBe(true);
    expect(isSpreadsheet('items.csv')).toBe(true);
    expect(isSpreadsheet('bill.pdf')).toBe(false);
  });
});

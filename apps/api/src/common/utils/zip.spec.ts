import { zipOf } from './zip';

/** Reads it back by the list at its end, as programs do. */
function read(zip: Buffer): Record<string, string> {
  const end = zip.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
  const files: Record<string, string> = {};
  let at = zip.readUInt32LE(end + 16);
  for (let left = zip.readUInt16LE(end + 10); left > 0; left -= 1) {
    expect(zip.toString('latin1', at, at + 4)).toBe('PK\x01\x02');
    const [size, nameLength, place] = [zip.readUInt32LE(at + 24), zip.readUInt16LE(at + 28), zip.readUInt32LE(at + 42)];
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
    expect(zip.toString('latin1', place, place + 4)).toBe('PK\x03\x04');
    expect(zip.readUInt32LE(place + 14)).toBe(zip.readUInt32LE(at + 16));
    const start = place + 30 + zip.readUInt16LE(place + 26);
    files[name] = zip.toString('utf8', start, start + size);
    at += 46 + nameLength;
  }
  expect(at).toBe(end);
  return files;
}

describe('a ZIP file', () => {
  it('gives back each file under its name', () => {
    const files = { 'payslip-2027-01-EX-1.pdf': 'one', 'நவம்பர்.pdf': 'two and more', 'empty.pdf': '' };
    expect(read(zipOf(Object.entries(files).map(([name, content]) => ({ name, content: Buffer.from(content) }))))).toEqual(files);
  });

  it('has the check sum that the format wants', () => {
    // The well-known one of "123456789".
    expect(zipOf([{ name: 'a', content: Buffer.from('123456789') }]).readUInt32LE(14)).toBe(0xcbf43926);
  });

  it('can be empty', () => expect(read(zipOf([]))).toEqual({}));
});

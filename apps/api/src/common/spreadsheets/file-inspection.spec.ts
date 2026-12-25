import * as XLSX from 'xlsx';
import { assertSafeXlsx, readZipDirectory } from './file-inspection';

const workbook = () => {
  const sheet = XLSX.utils.aoa_to_sheet(Array.from({ length: 2000 }, (_, at) => [`Person ${at}`]));
  return XLSX.write({ SheetNames: ['People'], Sheets: { People: sheet } }, { type: 'buffer', bookType: 'xlsx', compression: true }) as Buffer;
};

it('lets a caller allow less than the usual size', () => {
  const file = workbook();
  expect(() => assertSafeXlsx(file)).not.toThrow();
  expect(() => assertSafeXlsx(file, 10_000)).toThrow('expands to far more data');
});

it('refuses a workbook whose parts are larger than the file, or do not end where they say', () => {
  const [entry] = readZipDirectory(workbook());
  const withSize = (size: number) => {
    const file = workbook();
    file.writeUInt32LE(size, file.indexOf(Buffer.from('PK\x01\x02')) + 20);
    return file;
  };
  expect(() => assertSafeXlsx(withSize(entry.packedSize))).not.toThrow();
  expect(() => assertSafeXlsx(withSize(workbook().length))).toThrow('damaged');
  expect(() => assertSafeXlsx(withSize(entry.packedSize - 5))).toThrow('damaged');
});

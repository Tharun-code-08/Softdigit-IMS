import * as XLSX from 'xlsx';
import { assertSafeXlsx } from './file-inspection';

it('lets a caller allow less than the usual size', () => {
  const sheet = XLSX.utils.aoa_to_sheet(Array.from({ length: 2000 }, (_, at) => [`Person ${at}`]));
  const file = XLSX.write({ SheetNames: ['People'], Sheets: { People: sheet } }, { type: 'buffer', bookType: 'xlsx', compression: true }) as Buffer;
  expect(() => assertSafeXlsx(file)).not.toThrow();
  expect(() => assertSafeXlsx(file, 10_000)).toThrow('expands to far more data');
});

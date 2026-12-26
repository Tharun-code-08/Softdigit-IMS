import { Prisma } from '@prisma/client';
import * as XLSX from 'xlsx';
import type { AccountFacts } from '../../employees/bank-accounts';
import { bankFile, type FileLine, GENERAL, layoutName, whyNotInFile, wrongCells } from './bank-file';

const asha: FileLine = { name: 'Asha Rao', holder: 'Asha  Rao', account: '001234567890', ifsc: 'HDFC0000123', amount: new Prisma.Decimal('9000'), reference: 'SAL27013F9A0C1B2D', employeeCode: 'E-1' };
const bala: FileLine = { name: 'Bala Kumar', holder: ' M/s. Rao & Sons\n', account: '50100123456789', ifsc: 'ICIC0001234', amount: new Prisma.Decimal('500001.00'), reference: 'SAL27010B7C55AA91', employeeCode: 'E-2' };
const chitra: FileLine = { name: 'Chitra', holder: 'சித்ரா', account: '30211122233', ifsc: 'SBIN0070815', amount: new Prisma.Decimal('18866.34'), reference: 'SAL2701C0FFEE0012', employeeCode: '=1+1' };
const NAMES = ['No', 'Name on the account', 'Account number', 'IFSC', 'Amount', 'How', 'Our reference', 'Employee number'];

describe('the general file', () => {
  it('is this CSV file, letter by letter', () => {
    // A mark for UTF-8, each cell in quotes, two decimals without a comma, each line with its end, and no line for the total.
    const expected = '\uFEFF'
      + '"No","Name on the account","Account number","IFSC","Amount","How","Our reference","Employee number"\r\n'
      + '"1","Asha Rao","001234567890","HDFC0000123","9000.00","NEFT","SAL27013F9A0C1B2D","E-1"\r\n'
      + '"2","M/s. Rao & Sons","50100123456789","ICIC0001234","500001.00","NEFT","SAL27010B7C55AA91","E-2"\r\n'
      + '"3","சித்ரா","30211122233","SBIN0070815","18866.34","NEFT","SAL2701C0FFEE0012","\'=1+1"\r\n';
    expect(bankFile(GENERAL, 'csv', [asha, bala, chitra]).toString('utf8')).toBe(expected);
  });

  it('is this Excel sheet, cell by cell: only the place and the amount are numbers, and nothing is a formula', () => {
    const book = XLSX.read(bankFile(GENERAL, 'xlsx', [asha, bala, chitra]), { type: 'buffer', cellFormula: true });
    expect(book.SheetNames).toEqual(['Salaries']);
    const sheet = book.Sheets.Salaries;
    expect(sheet['!ref']).toBe('A1:H4');
    const rows = [0, 1, 2, 3].map((r) => [0, 1, 2, 3, 4, 5, 6, 7].map((c) => { const { t, v, f } = sheet[XLSX.utils.encode_cell({ r, c })] as XLSX.CellObject; return f === undefined ? [t, v] : ['formula', f]; }));
    expect(rows).toEqual([
      NAMES.map((name) => ['s', name]),
      [['n', 1], ['s', 'Asha Rao'], ['s', '001234567890'], ['s', 'HDFC0000123'], ['n', 9000], ['s', 'NEFT'], ['s', 'SAL27013F9A0C1B2D'], ['s', 'E-1']],
      [['n', 2], ['s', 'M/s. Rao & Sons'], ['s', '50100123456789'], ['s', 'ICIC0001234'], ['n', 500001], ['s', 'NEFT'], ['s', 'SAL27010B7C55AA91'], ['s', 'E-2']],
      [['n', 3], ['s', 'சித்ரா'], ['s', '30211122233'], ['s', 'SBIN0070815'], ['n', 18866.34], ['s', 'NEFT'], ['s', 'SAL2701C0FFEE0012'], ['s', '=1+1']],
    ]);
  });

  it('keeps text as text in Excel, also when somebody edits a cell', () => {
    const { Salaries: sheet } = XLSX.read(bankFile(GENERAL, 'xlsx', [asha]), { type: 'buffer', cellNF: true }).Sheets;
    expect(['B2', 'C2', 'D2', 'F2', 'G2', 'H2'].map((cell) => (sheet[cell] as XLSX.CellObject).z)).toEqual(Array(6).fill('@'));
    expect((sheet.E2 as XLSX.CellObject).z).not.toBe('@');
  });

  it('keeps the paise of the largest amount that a payslip can have', () => {
    const largest = { ...asha, amount: new Prisma.Decimal('999999999.99') };
    expect(bankFile(GENERAL, 'csv', [largest]).toString()).toContain('"999999999.99"');
    expect((XLSX.read(bankFile(GENERAL, 'xlsx', [largest]), { type: 'buffer' }).Sheets.Salaries.E2 as XLSX.CellObject).v).toBe(999999999.99);
  });

  it('has a name with its version, which is kept with each file', () => {
    expect(layoutName(GENERAL)).toBe('GENERAL 1');
    expect(GENERAL.columns.map(({ name }) => name)).toEqual(NAMES);
  });
});

describe('what a file cannot hold', () => {
  const wrongSign = (which: string) => `The name on the account of Asha Rao has ${which}. A bank file cannot hold it, so enter the name without it.`;
  const NO_LETTER = 'The name on the account of Asha Rao has to begin with a letter or a digit.';
  const EMPTY = 'The name on the account of Asha Rao is empty.';
  const NUMBER = 'The account number of Asha Rao has other signs than letters and digits.';
  const CODE = 'The IFSC code of Asha Rao is not complete. It looks like HDFC0000123.';

  it.each([
    ...[['=HYPERLINK("x")', '='], ['+Asha', '+'], ['@Asha', '@'], ['Rao, Asha', ','], ['Asha "Rao"', '"'], ['Asha;Rao', ';'], ['Asha|Rao', '|'], ['D\u2019Souza', '\u2019']].map(([holder, sign]) => [{ holder }, wrongSign(`the sign ${sign}`)] as const),
    ...[['Asha\u200bRao', 'Asha'], ['ರಾಜ್\u200cಕುಮಾರ್', 'ರಾಜ್'], ['ന്\u200d', 'ന്']].map(([holder, before]) => [{ holder }, wrongSign(`a sign that cannot be seen, behind "${before}"`)] as const),
    [{ holder: '-Asha' }, NO_LETTER] as const, [{ holder: '' }, EMPTY] as const, [{ holder: ' ' }, EMPTY] as const,
    ...['-12345', '12/34567', '123', '12 345 678', '1'.repeat(31), ''].map((account) => [{ account }, NUMBER] as const),
    ...['HDFC1000123', 'hdfc0000123', 'HDFC000012', 'HDFC00001234', 'HDFC0000123 ', ''].map((ifsc) => [{ ifsc }, CODE] as const),
  ])('%j', (wrong, text) => {
    const line = { ...asha, ...wrong };
    expect(wrongCells(GENERAL, [bala, line])).toEqual([{ at: 1, text }]);
    // Not even when nobody has asked.
    expect(() => bankFile(GENERAL, 'csv', [bala, line])).toThrow();
  });

  it('names every wrong cell, and no number in it', () => {
    const wrong = wrongCells(GENERAL, [{ ...asha, holder: '=1', account: '99-88-77', ifsc: 'X' }, bala]);
    expect(wrong).toEqual([{ at: 0, text: wrongSign('the sign =') }, { at: 0, text: NUMBER }, { at: 0, text: CODE }]);
    expect(JSON.stringify(wrong)).not.toContain('99-88');
  });

  it('is not a name with dots, brackets, an apostrophe or other letters', () => {
    for (const holder of ['Asha\nRao', "D'Souza (Minor)", 'A.K. Rao-Iyer', '3M India', 'José', 'சித்ரா']) expect(wrongCells(GENERAL, [{ ...asha, holder }])).toEqual([]);
  });

  it('is nobody, an amount that is no money, or one payment twice', () => {
    for (const lines of [[], [{ ...asha, amount: new Prisma.Decimal(0) }], [{ ...asha, amount: new Prisma.Decimal(-1) }], [{ ...asha, amount: new Prisma.Decimal('1.005') }], [asha, { ...bala, reference: asha.reference }]]) {
      for (const format of ['csv', 'xlsx'] as const) expect(() => bankFile(GENERAL, format, lines)).toThrow('This bank file must not be made');
    }
  });
});

it('says what is missing without opening a number', () => {
  const account: AccountFacts = { holder: 'Asha Rao', ifsc: 'HDFC0000123', upiId: null, sealed: { hint: '7890', kekId: 'k', wrappedKey: 'w', ciphertext: 'c' } };
  const why = (more: Partial<AccountFacts> | null) => whyNotInFile('Asha Rao', more && { ...account, ...more });
  expect(why({})).toBeNull();
  expect(why(null)).toBe('Asha Rao has no bank account here.');
  expect(why({ holder: null, ifsc: null, sealed: null })).toBe('Asha Rao has no bank account here.');
  expect(why({ sealed: null })).toBe('The account number of Asha Rao is missing.');
  expect(why({ holder: null })).toBe('The name on the account of Asha Rao is missing.');
  expect(why({ ifsc: null })).toBe('The IFSC code of Asha Rao is missing.');
  expect(why({ ifsc: 'HDFC123' })).toBe('The IFSC code of Asha Rao is not complete. It looks like HDFC0000123.');
});

import * as XLSX from 'xlsx';
import { contentOf, fill, htmlOf } from './table-file';

const render = jest.fn().mockResolvedValue(Buffer.from('%PDF'));
jest.mock('../pdf/html-to-pdf.service', () => ({ renderHtmlToPdfBuffer: (...sent: unknown[]) => render(...sent) }));

const tableWith = (count: number) => fill(Array.from({ length: count }, (_, n) => ({ name: `Shop ${n + 1}`, people: n })), [['Shop', (line) => line.name], ['People', (line) => line.people]]);
const page = jest.fn().mockResolvedValue('<p>page</p>');

describe('a table as a file', () => {
  beforeEach(() => jest.clearAllMocks());

  it('is a CSV or an Excel file without a page being made', async () => {
    expect((await contentOf(tableWith(1), 'csv', 'Shops', page)).toString('utf8')).toBe('\uFEFF"Shop","People"\r\n"Shop 1","0"\r\n');
    expect(XLSX.read(await contentOf(tableWith(1), 'xlsx', 'Shops', page), { type: 'buffer' }).SheetNames).toEqual(['Shops']);
    expect([page, render].map((mock) => mock.mock.calls.length)).toEqual([0, 0]);
  });

  it('is a PDF of at most 2,000 lines', async () => {
    expect((await contentOf(tableWith(2000), 'pdf', 'Shops', page)).toString()).toBe('%PDF');
    expect(render).toHaveBeenCalledWith('<p>page</p>', { pageSize: 'css' });
    await expect(contentOf(tableWith(2001), 'pdf', 'Shops', page)).rejects.toMatchObject({ status: 400, response: { details: { field: 'format' }, message: expect.stringContaining('2001') } });
    expect(render).toHaveBeenCalledTimes(1);
  });

  it('has the title of the report on its page', () => {
    const html = htmlOf(tableWith(1), { company: 'Rao & Sons', title: 'Shops <all>', from: '2026-12-01', to: '2026-12-24', shop: null, search: null, made: '2026-12-25 10:00' });
    for (const text of ['<title>Shops &lt;all&gt;</title>', '<h1>Shops &lt;all&gt;</h1>', 'Rao &amp; Sons', 'All shops']) expect(html).toContain(text);
  });
});

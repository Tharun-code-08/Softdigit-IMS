import { companyInvoicePaperSize, htmlForPaper, INVOICE_PAPER_SIZE_KEY, parsePaperSize } from './paper-size';

describe('invoice paper size', () => {
  it('reads the names a setting or a link may use', () => {
    expect(parsePaperSize('half-a4')).toBe('HALF_A4');
    expect(parsePaperSize('HALF_A4')).toBe('HALF_A4');
    expect(parsePaperSize('a5')).toBe('HALF_A4');
    expect(parsePaperSize('a4')).toBe('A4');
    expect(parsePaperSize(' Full A4 ')).toBe('A4');
    expect(parsePaperSize('letter')).toBeNull();
    expect(parsePaperSize(undefined)).toBeNull();
  });

  it('is half A4 unless the company chose full A4', async () => {
    const prisma = (value: string | null) => ({ companySetting: { findUnique: jest.fn().mockResolvedValue(value === null ? null : { value }) } }) as never;
    await expect(companyInvoicePaperSize(prisma(null), 'c1')).resolves.toBe('HALF_A4');
    await expect(companyInvoicePaperSize(prisma('A4'), 'c1')).resolves.toBe('A4');
    await expect(companyInvoicePaperSize(prisma('rubbish'), 'c1')).resolves.toBe('HALF_A4');
    await expect(companyInvoicePaperSize(prisma('A4'), null)).resolves.toBe('HALF_A4');
    const reader = prisma('HALF_A4') as unknown as { companySetting: { findUnique: jest.Mock } };
    await companyInvoicePaperSize(reader as never, 'c1');
    expect(reader.companySetting.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId_key: { companyId: 'c1', key: INVOICE_PAPER_SIZE_KEY } } }));
  });

  it('tightens the layout for half A4 and leaves full A4 alone', () => {
    const html = '<html><head><style>body{}</style></head><body>x</body></html>';
    expect(htmlForPaper(html, 'A4')).toBe(html);
    const half = htmlForPaper(html, 'HALF_A4');
    expect(half).toContain('<style data-paper="half-a4">');
    expect(half).toContain('@page { size: 210mm 148.5mm;');
    expect(half).toContain('.items tr.pad { display: none; }');
    // After the template's own styles, so it wins.
    expect(half.indexOf('data-paper')).toBeGreaterThan(half.indexOf('body{}'));
  });
});

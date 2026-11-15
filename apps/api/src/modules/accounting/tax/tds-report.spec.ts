import { panKind, summarizeTds, tdsReportCsv, type TdsReportRow } from './tds-report';

const row = (over: Partial<TdsReportRow>): TdsReportRow => ({
  date: '2026-11-15',
  documentType: 'BILL',
  documentId: 'd',
  documentNumber: 'SBILL-1',
  reference: null,
  supplierId: 'v-1',
  supplierName: 'Ravi Builders',
  pan: 'AABCT1332L',
  panKind: 'OTHER',
  sectionId: 's-c',
  sectionCode: '194C',
  amount: '0.00',
  taxedOnAdvance: '0.00',
  taxable: '0.00',
  rate: '2',
  tds: '0.00',
  certificateNumber: null,
  ...over,
});

describe('TDS computation report', () => {
  it("tells an individual's PAN from anyone else's, and no PAN", () => {
    expect([panKind('ABCPT1234D'), panKind('AABCT1332L'), panKind(null)]).toEqual(['INDIVIDUAL', 'OTHER', 'NO_PAN']);
  });

  it('totals per section, then per supplier by name, and overall', () => {
    const rows = [
      row({ documentType: 'ADVANCE', documentNumber: 'PE-1', amount: '60000.00', taxable: '60000.00', tds: '1200.00' }),
      row({ documentNumber: 'SBILL-2', amount: '40000.00', taxedOnAdvance: '10000.00', taxable: '30000.00', tds: '600.00' }),
      row({ supplierId: 'v-2', supplierName: 'Asha Interiors', pan: null, panKind: 'NO_PAN', documentNumber: 'SBILL-3', amount: '35000.00', taxable: '35000.00', rate: '20', tds: '7000.00' }),
      row({ sectionId: 's-j', sectionCode: '194J(b)', supplierId: 'v-3', supplierName: 'Consultant', documentNumber: 'SBILL-4', amount: '60000.00', taxable: '60000.00', rate: '10', tds: '6000.00' }),
    ];
    const { sections, totals } = summarizeTds(rows, new Map([['s-c', 'Payment to contractors'], ['s-j', 'Fees for professional services']]));
    expect(sections.map((s) => [s.sectionCode, s.sectionName, s.documents, s.taxable, s.tds])).toEqual([
      ['194C', 'Payment to contractors', 3, '125000.00', '8800.00'],
      ['194J(b)', 'Fees for professional services', 1, '60000.00', '6000.00'],
    ]);
    expect(sections[0].suppliers.map((s) => [s.supplierName, s.panKind, s.documents, s.taxable, s.tds])).toEqual([
      ['Asha Interiors', 'NO_PAN', 1, '35000.00', '7000.00'],
      ['Ravi Builders', 'OTHER', 2, '90000.00', '1800.00'],
    ]);
    expect(totals).toEqual({ documents: 4, taxable: '185000.00', tds: '14800.00' });
  });

  it('writes one CSV line per document, quoted, with formulas neutralised', () => {
    const csv = tdsReportCsv([row({ documentType: 'ADVANCE', documentNumber: 'PE-1', reference: '=HYPERLINK("x")', amount: '60000.00', taxable: '60000.00', tds: '1200.00', certificateNumber: 'LDC/1' })]);
    const [header, line] = csv.trimEnd().split('\n');
    expect(header).toBe('"Date","Document","Number","Supplier reference","Supplier","PAN","PAN type","Section","Amount","Taxed on advance","Taxable","Rate %","TDS","Certificate"');
    expect(line).toBe('"2026-11-15","Advance","PE-1","\'=HYPERLINK(""x"")","Ravi Builders","AABCT1332L","Other","194C","60000.00","0.00","60000.00","2","1200.00","LDC/1"');
  });
});

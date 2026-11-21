import { Prisma } from '@prisma/client';
import { documentRegister, documentRegisterCsv, headerLine, hsnSummary, hsnSummaryCsv, importOfGoodsLines, itemRegister, type RegisterDocument, type RegisterLine, salesOrderLine } from './gst-registers';

const D = (n: number) => new Prisma.Decimal(n);
const line = (over: Partial<RegisterLine> = {}): RegisterLine => ({
  hsn: '1006',
  description: 'Rice',
  quantity: D(10),
  uom: 'kg',
  rate: D(5),
  taxable: D(1000),
  cgst: D(25),
  sgst: D(25),
  igst: D(0),
  cess: D(0),
  ...over,
});
const doc = (over: Partial<RegisterDocument> = {}): RegisterDocument => ({
  date: '2026-11-10',
  documentType: 'INVOICE',
  documentId: 'd-1',
  number: 'INV-1',
  reference: null,
  partyId: 'c-1',
  partyName: 'Ravi Stores',
  partyGstin: '29AABCT1332L1ZA',
  ownGstin: '29AAACS1234A1Z5',
  placeOfSupply: '29',
  interState: false,
  reverseCharge: false,
  sign: 1,
  lines: [line()],
  ...over,
});

describe('GST registers', () => {
  it('reads a sales order line the way it was priced: CGST from the taxable value, SGST the rest; IGST whole', () => {
    // 1,000 at 18%: 180 of GST (90 + 90), and 10 of cess.
    const intra = salesOrderLine({ quantity: 2, uom: 'pcs', lineValue: 1190, taxAmount: 190, cgstRate: 9, sgstRate: 9, igstRate: 0, cessAmount: 10, product: { hsnCode: '8471', description: 'Laptop' } });
    expect([intra.hsn, intra.rate.toString(), intra.taxable.toFixed(2), intra.cgst.toFixed(2), intra.sgst.toFixed(2), intra.igst.toFixed(2), intra.cess.toFixed(2)]).toEqual(['8471', '18', '1000.00', '90.00', '90.00', '0.00', '10.00']);
    const inter = salesOrderLine({ quantity: 1, uom: 'pcs', lineValue: 1180, taxAmount: 180, cgstRate: 0, sgstRate: 0, igstRate: 18 });
    expect([inter.rate.toString(), inter.igst.toFixed(2), inter.cgst.toFixed(2), inter.hsn]).toEqual(['18', '180.00', '0.00', null]);
  });

  it('reads a document without lines from its header totals', () => {
    const header = headerLine({ taxable: 2000, cgst: 60, sgst: 60, igst: 0, cess: 0 });
    expect([header.hsn, header.rate.toString(), header.taxable.toFixed(2)]).toEqual([null, '6', '2000.00']);
  });

  it('lists each document signed: credit notes take tax back, and the totals net them', () => {
    const { rows, totals } = documentRegister([
      doc(),
      doc({ documentType: 'CREDIT_NOTE', documentId: 'd-2', number: 'CN-1', reference: 'INV-1', sign: -1, lines: [line({ quantity: D(2), taxable: D(200), cgst: D(5), sgst: D(5) })] }),
    ]);
    expect(rows.map((r) => [r.number, r.taxable, r.cgst, r.total])).toEqual([
      ['INV-1', '1000.00', '25.00', '1050.00'],
      ['CN-1', '-200.00', '-5.00', '-210.00'],
    ]);
    expect(totals).toEqual({ documents: 2, taxable: '800.00', cgst: '20.00', sgst: '20.00', igst: '0.00', cess: '0.00', total: '840.00' });
  });

  it('splits purchase tax into what input tax credit may be taken on, and counts reverse charge bills at their value', () => {
    const { rows, totals } = documentRegister(
      [
        doc({ documentType: 'BILL', number: 'SB-1', lines: [line(), line({ hsn: '8703', taxable: D(100000), rate: D(28), cgst: D(14000), sgst: D(14000), itcEligible: false })] }),
        doc({ documentType: 'BILL', documentId: 'd-2', number: 'SB-2', reverseCharge: true, lines: [line({ hsn: '9954', taxable: D(5000), rate: D(18), cgst: D(450), sgst: D(450) })] }),
      ],
      true,
    );
    expect(rows.map((r) => [r.number, r.itcEligible, r.itcIneligible, r.total])).toEqual([
      ['SB-1', '50.00', '28000.00', '129050.00'],
      ['SB-2', '900.00', '0.00', '5000.00'],
    ]);
    expect([totals.itcEligible, totals.itcIneligible, totals.total]).toEqual(['950.00', '28000.00', '134050.00']);
  });

  it('lists each line signed', () => {
    const { rows, totals } = itemRegister([doc({ sign: -1, documentType: 'CREDIT_NOTE', number: 'CN-1' })]);
    expect(rows.map((r) => [r.number, r.hsn, r.quantity, r.taxable])).toEqual([['CN-1', '1006', '-10', '-1000.00']]);
    expect(totals.taxable).toBe('-1000.00');
  });

  it('summarises by B2B or B2C, HSN, rate and unit, net of credit notes, with the HSN code descriptions', () => {
    const { rows, totals } = hsnSummary(
      [
        doc(),
        doc({ documentId: 'd-2', number: 'INV-2', partyGstin: null, lines: [line({ quantity: D(4), taxable: D(400), cgst: D(10), sgst: D(10) }), line({ hsn: null, description: 'Gift wrap', rate: D(0), quantity: D(1), uom: 'nos', taxable: D(50), cgst: D(0), sgst: D(0) })] }),
        doc({ documentId: 'd-3', number: 'CN-1', documentType: 'CREDIT_NOTE', sign: -1, lines: [line({ quantity: D(1), taxable: D(100), cgst: D(2.5), sgst: D(2.5) })] }),
      ],
      { splitB2b: true, hsnDescriptions: new Map([['1006', 'Rice']]) },
    );
    expect(rows.map((r) => [r.b2b, r.hsn, r.description, r.uom, r.rate, r.quantity, r.taxable, r.cgst, r.total])).toEqual([
      [true, '1006', 'Rice', 'KG', '5', '9', '900.00', '22.50', '945.00'],
      [false, '1006', 'Rice', 'KG', '5', '4', '400.00', '10.00', '420.00'],
      [false, 'Not given', 'Gift wrap', 'NOS', '0', '1', '50.00', '0.00', '50.00'],
    ]);
    expect([totals.quantity, totals.taxable, totals.total]).toEqual(['14', '1350.00', '1415.00']);
  });

  it('writes the registers and the HSN summary as CSV', () => {
    const { rows } = documentRegister([doc()], true);
    expect(documentRegisterCsv(rows, true).split('\n')[0]).toBe(
      '"Date","Document","Number","Supplier invoice","Supplier","GSTIN","Our GSTIN","Place of supply","Inter-state","Reverse charge","Taxable","CGST","SGST","IGST","Cess","Total","ITC eligible","ITC not eligible"',
    );
    const hsn = hsnSummary([doc()], { splitB2b: true });
    expect(hsnSummaryCsv(hsn.rows, true).split('\n')[1]).toBe('"B2B","1006","Rice","KG","5","10","1000.00","0.00","25.00","25.00","0.00","1050.00"');
  });
  it("leaves an import of goods' lines without GST to its bill of entry, so the goods count once", () => {
    // 100 spindles bought abroad at 0% on the bill, and on the bill of entry at 5% on the assessable value plus duty.
    const billLines = [line({ hsn: '84483310', description: 'Spindles', quantity: D(100), uom: 'nos', rate: D(0), taxable: D(252000), cgst: D(0), sgst: D(0), igst: D(0) })];
    const kept = importOfGoodsLines(billLines, true);
    expect(kept).toEqual([]);
    // A bill that is not an import of goods (or an import of services) keeps its 0% lines; GST lines always stay.
    expect(importOfGoodsLines(billLines, false)).toHaveLength(1);
    const withIgst = line({ rate: D(18), igst: D(180), cgst: D(0), sgst: D(0) });
    expect(importOfGoodsLines([withIgst], true)).toEqual([withIgst]);
    const entry = doc({ documentType: 'BILL_OF_ENTRY', documentId: 'boe-1', number: '4567890', sign: 1, lines: [line({ hsn: '84483310', description: 'Spindles', quantity: D(100), uom: 'nos', rate: D(5), taxable: D(277500), cgst: D(0), sgst: D(0), igst: D(13875) })] });
    const { rows } = hsnSummary([entry], { splitB2b: false });
    expect(rows.map((r) => [r.hsn, r.quantity, r.rate, r.igst])).toEqual([['84483310', '100', '5', '13875.00']]);
  });
});

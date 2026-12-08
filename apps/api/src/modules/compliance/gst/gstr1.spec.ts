import { Prisma } from '@prisma/client';
import type { RegisterDocument, RegisterLine } from './gst-registers';
import { buildGstr1, documentSeries, gstr1Json, uqcFor } from './gstr1';

const D = (n: number) => new Prisma.Decimal(n);
const intra = (taxable: number, rate = 5, over: Partial<RegisterLine> = {}): RegisterLine => ({
  hsn: '5007',
  description: 'Silk',
  quantity: D(1),
  uom: 'NOS',
  rate: D(rate),
  taxable: D(taxable),
  cgst: D((taxable * rate) / 200),
  sgst: D((taxable * rate) / 200),
  igst: D(0),
  cess: D(0),
  ...over,
});
const inter = (taxable: number, rate = 5): RegisterLine => ({ ...intra(taxable, rate), cgst: D(0), sgst: D(0), igst: D((taxable * rate) / 100) });
let seq = 0;
const doc = (over: Partial<RegisterDocument>): RegisterDocument => ({
  date: '2026-11-10',
  documentType: 'INVOICE',
  documentId: `d-${++seq}`,
  number: `INV-${seq}`,
  reference: null,
  partyId: 'c',
  partyName: 'Buyer',
  partyGstin: null,
  ownGstin: '29AAACW1234K1ZB',
  placeOfSupply: '29',
  interState: false,
  reverseCharge: false,
  sign: 1,
  lines: [intra(1000)],
  ...over,
});
const REG = '29AABCT1332L1ZA';

describe('GSTR-1', () => {
  it('sorts invoices and notes into B2B, B2CL, B2CS, CDNR and CDNUR', () => {
    const model = buildGstr1(
      [
        doc({ number: 'INV-1', partyGstin: REG, lines: [intra(20000), intra(400, 18)] }),
        // Unregistered, inter-state: above ₹1 lakh on its own (B2CL); at or below, into B2CS.
        doc({ number: 'INV-2', placeOfSupply: '33', interState: true, lines: [inter(150000)] }),
        doc({ number: 'INV-3', placeOfSupply: '33', interState: true, lines: [inter(10000)] }),
        doc({ number: 'INV-4', lines: [intra(3000)] }),
        doc({ number: 'CN-1', documentType: 'CREDIT_NOTE', sign: -1, partyGstin: REG, reference: 'INV-1', lines: [intra(2000)] }),
        doc({ number: 'CN-2', documentType: 'CREDIT_NOTE', sign: -1, placeOfSupply: '33', interState: true, reference: 'INV-2', referenceValue: D(157500), lines: [inter(5000)] }),
        // A note on a small B2C sale nets into B2CS.
        doc({ number: 'CN-3', documentType: 'CREDIT_NOTE', sign: -1, reference: 'INV-4', referenceValue: D(3150), lines: [intra(1000)] }),
      ],
      [],
    );
    expect(model.b2b.map((i) => [i.number, i.value, i.items.map((it) => [it.rate, it.taxable, it.cgst])])).toEqual([['INV-1', '21472.00', [['5', '20000.00', '500.00'], ['18', '400.00', '36.00']]]]);
    expect(model.b2cl.map((i) => [i.number, i.placeOfSupply, i.value])).toEqual([['INV-2', '33', '157500.00']]);
    expect(model.b2cs.map((r) => [r.supplyType, r.placeOfSupply, r.rate, r.taxable, r.igst, r.cgst])).toEqual([
      ['INTER', '33', '5', '10000.00', '500.00', '0.00'],
      ['INTRA', '29', '5', '2000.00', '0.00', '50.00'],
    ]);
    expect(model.cdnr.map((n) => [n.noteType, n.number, n.against, n.value])).toEqual([['C', 'CN-1', 'INV-1', '2100.00']]);
    expect(model.cdnur.map((n) => [n.noteType, n.number])).toEqual([['C', 'CN-2']]);
    expect(model.summary.map((s) => [s.section, s.documents, s.taxable])).toEqual([
      ['B2B', 1, '20400.00'],
      ['B2CL', 1, '150000.00'],
      ['B2CS', 3, '12000.00'],
      ['CDNR', 1, '-2000.00'],
      ['CDNUR', 1, '-5000.00'],
    ]);
  });

  it('reports 0% lines as nil-rated, apart from the taxed lines of the same invoice', () => {
    const model = buildGstr1(
      [
        doc({ partyGstin: REG, lines: [intra(1000), intra(500, 0, { hsn: '1006', description: 'Rice' })] }),
        doc({ placeOfSupply: '33', interState: true, lines: [intra(800, 0, { hsn: '1006' })] }),
      ],
      [],
    );
    expect(model.b2b[0].items.map((i) => i.rate)).toEqual(['5']);
    // Table 8's order: inter-state B2B, intra-state B2B, inter-state B2C, intra-state B2C.
    expect(model.nil).toEqual([
      { supplyType: 'INTRAB2B', nilRated: '500.00' },
      { supplyType: 'INTRB2C', nilRated: '800.00' },
    ]);
    // The invoice of only nil-rated goods is not a B2C document at all.
    expect(model.b2cs).toEqual([]);
  });

  it('counts the documents issued per series, cancelled ones included', () => {
    expect(
      documentSeries([
        { kind: 'INVOICE', number: 'INV-2026-27-00012', cancelled: false },
        { kind: 'INVOICE', number: 'INV-2026-27-00010', cancelled: false },
        { kind: 'INVOICE', number: 'INV-2026-27-00011', cancelled: true },
        { kind: 'INVOICE', number: 'POS-0007', cancelled: false },
        { kind: 'CREDIT_NOTE', number: 'CN-0001', cancelled: false },
      ]),
    ).toEqual([
      { kind: 'INVOICE', from: 'INV-2026-27-00010', to: 'INV-2026-27-00012', total: 3, cancelled: 1, issued: 2 },
      { kind: 'INVOICE', from: 'POS-0007', to: 'POS-0007', total: 1, cancelled: 0, issued: 1 },
      { kind: 'CREDIT_NOTE', from: 'CN-0001', to: 'CN-0001', total: 1, cancelled: 0, issued: 1 },
    ]);
  });

  it("writes the GST portal's JSON: grouped by buyer, DD-MM-YYYY dates, rate items, and no empty sections", () => {
    const model = buildGstr1(
      [doc({ number: 'INV-1', partyGstin: REG, lines: [intra(20000)] }), doc({ number: 'INV-2', lines: [intra(1000)] }), doc({ number: 'CN-1', documentType: 'CREDIT_NOTE', sign: -1, partyGstin: REG, lines: [intra(2000)] })],
      [{ kind: 'INVOICE', number: 'INV-1', cancelled: false }, { kind: 'INVOICE', number: 'INV-2', cancelled: false }, { kind: 'CREDIT_NOTE', number: 'CN-1', cancelled: false }],
    );
    const json = gstr1Json(model, '29AAACW1234K1ZB', '112026');
    expect(Object.keys(json)).toEqual(['gstin', 'fp', 'b2b', 'b2cs', 'cdnr', 'hsn', 'doc_issue']);
    expect(json.b2b).toEqual([
      { ctin: REG, inv: [{ inum: 'INV-1', idt: '10-11-2026', val: 21000, pos: '29', rchrg: 'N', inv_typ: 'R', itms: [{ num: 1, itm_det: { rt: 5, txval: 20000, iamt: 0, camt: 500, samt: 500, csamt: 0 } }] }] },
    ]);
    expect(json.b2cs).toEqual([{ sply_ty: 'INTRA', pos: '29', typ: 'OE', rt: 5, txval: 1000, camt: 25, samt: 25, csamt: 0 }]);
    expect((json.cdnr as { nt: { ntty: string; val: number }[] }[])[0].nt[0]).toMatchObject({ ntty: 'C', val: 2100 });
    expect((json.hsn as { hsn_b2b: { uqc: string; qty: number }[] }).hsn_b2b[0]).toMatchObject({ uqc: 'NOS', qty: 0 });
    expect(json.doc_issue).toEqual({
      doc_det: [
        { doc_num: 1, docs: [{ num: 1, from: 'INV-1', to: 'INV-2', totnum: 2, cancel: 0, net_issue: 2 }] },
        { doc_num: 5, docs: [{ num: 1, from: 'CN-1', to: 'CN-1', totnum: 1, cancel: 0, net_issue: 1 }] },
      ],
    });
  });

  it('maps units to GST unit codes, with none for services, and warns of lines without HSN codes', () => {
    expect([uqcFor('kg', '1006'), uqcFor('Pcs', '6109'), uqcFor('tray', '0407'), uqcFor('hrs', '9983')]).toEqual(['KGS', 'PCS', 'OTH', 'NA']);
    const model = buildGstr1([doc({ lines: [intra(100, 5, { hsn: null })] })], []);
    expect(model.warnings).toEqual(['1 line has no HSN code; table 12 needs one for every line.']);
  });
});

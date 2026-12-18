import { describe, expect, it } from 'vitest';
import { buildBatchRemark, buildGiRemarks, goodsIssueBody, goodsIssueProblem, issuedLines, linesFromSalesOrder, manualLine, type GiFormValues, type GiLineDraft } from './goods-issue-form';

const line = (over: Partial<GiLineDraft> = {}): GiLineDraft => ({ productId: 'p1', label: 'RICE1 — Basmati', soQty: 0, batch: '', issueQty: '2', uom: 'KG', ...over });
const values = (over: Partial<GiFormValues> = {}): GiFormValues => ({
  issueType: 'Production',
  otherReason: '',
  salesOrder: null,
  shopId: 's1',
  storageLocation: null,
  giDate: '2026-12-18',
  notes: '',
  lines: [line()],
  ...over,
});
const stock = new Map([['p1', 10]]);

describe('the sales order fills the lines', () => {
  const order = {
    items: [
      { productId: 'p1', quantity: 10, shippedQty: 4, uom: 'KG', product: { productCode: 'RICE1', description: 'Basmati', isSerialised: false } },
      { productId: 'p2', quantity: 3, shippedQty: 3, product: { productCode: 'DAL2', description: 'Toor dal', isSerialised: true } },
    ],
  };

  it('issues only what is still unshipped, and a fully shipped line starts at 0', () => {
    const lines = linesFromSalesOrder(order, true);
    expect(lines.map((l) => [l.productId, l.soQty, l.issueQty])).toEqual([['p1', 10, '6'], ['p2', 3, '0']]);
    expect(lines[0]!.label).toBe('RICE1 — Basmati');
    expect(lines[1]!.uom).toBe('pcs');
  });

  it('asks for serials only when the serials module is on and the product is serial-numbered', () => {
    expect(linesFromSalesOrder(order, true)[1]!.serialised).toBe(true);
    expect(linesFromSalesOrder(order, false)[1]!.serialised).toBe(false);
  });
});

describe('what must be fixed before saving, in the web’s words', () => {
  it('needs a plant, a date that is not in the future, and a reason for Others', () => {
    expect(goodsIssueProblem(values({ shopId: '' }), stock, '2026-12-18')).toBe('Select a plant before saving');
    expect(goodsIssueProblem(values({ giDate: '2026-12-19' }), stock, '2026-12-18')).toBe('Issue date cannot be in the future');
    expect(goodsIssueProblem(values({ giDate: '' }), stock, '2026-12-18')).toBe('Issue date cannot be in the future');
    expect(goodsIssueProblem(values({ issueType: 'Others', otherReason: '  ' }), stock, '2026-12-18')).toBe('Enter the other reason for this issue');
    expect(goodsIssueProblem(values({ issueType: 'Others', otherReason: 'Sample' }), stock, '2026-12-18')).toBeNull();
  });

  it('needs a line with a quantity above 0 that the plant can cover', () => {
    expect(goodsIssueProblem(values({ lines: [] }), stock, '2026-12-18')).toBe('Add at least one line with an issue quantity greater than zero');
    expect(goodsIssueProblem(values({ lines: [line({ issueQty: '0' })] }), stock, '2026-12-18')).toMatch(/at least one line/);
    expect(goodsIssueProblem(values({ lines: [line({ issueQty: '11' })] }), stock, '2026-12-18')).toMatch(/cannot exceed available stock at the selected plant \(RICE1: 10 available\)/);
    expect(goodsIssueProblem(values({ lines: [line({ issueQty: '10' })] }), stock, '2026-12-18')).toBeNull();
    // A product the plant holds none of can not be issued; one whose stock is not known here is left to the server.
    expect(goodsIssueProblem(values({ lines: [line({ productId: 'p9' })] }), new Map([['p9', 0]]), '2026-12-18')).toMatch(/0 available/);
    expect(goodsIssueProblem(values({ lines: [line({ productId: 'p9' })] }), stock, '2026-12-18')).toBeNull();
  });

  it('leaves out lines with no quantity, as the web does', () => {
    expect(issuedLines([line(), line({ productId: 'p2', issueQty: '0' }), line({ productId: '', issueQty: '3' })]).map((l) => l.productId)).toEqual(['p1']);
  });
});

describe('the issue sent to the server', () => {
  it('sends the type, date, plant and the lines with a quantity', () => {
    const body = goodsIssueBody(values({ lines: [line(), line({ productId: 'p2', issueQty: '0' })] }));
    expect(body).toEqual({ giDate: '2026-12-18', shopId: 's1', issueType: 'Production', items: [{ productId: 'p1', quantity: 2, uom: 'KG' }] });
  });

  it('writes the sales order reference, the notes, the storage location and batches into the remarks', () => {
    const body = goodsIssueBody(values({
      issueType: 'Sales Order',
      salesOrder: { id: 'so1', soNumber: 'SO-12' },
      notes: 'Urgent',
      storageLocation: { id: 'l1', name: 'Rack A' },
      lines: [line({ batch: 'B-17' })],
    }));
    expect(body.remarks).toBe('Reference: SO-12\nUrgent\nStorage: Rack A\nBatch: RICE1 B-17');
  });

  it('keeps the other reason only for Others, and a reference only for a Sales Order', () => {
    expect(goodsIssueBody(values({ issueType: 'Others', otherReason: ' Sample ' }))).toMatchObject({ issueType: 'Others', otherReason: 'Sample' });
    expect(goodsIssueBody(values({ issueType: 'Damage', otherReason: 'stale' }))).not.toHaveProperty('otherReason');
    expect(goodsIssueBody(values({ issueType: 'Damage', salesOrder: { id: 'so1', soNumber: 'SO-12' } })).remarks).toBeUndefined();
  });

  it('names the serials that leave on a serial-numbered line', () => {
    const body = goodsIssueBody(values({ lines: [line({ serialised: true, serials: ['S1', 'S2'] })] }));
    expect(body.items[0]).toEqual({ productId: 'p1', quantity: 2, uom: 'KG', serialNumbers: ['S1', 'S2'] });
  });

  it('builds the remarks pieces on their own', () => {
    expect(buildGiRemarks(undefined, ' note ')).toBe('note');
    expect(buildGiRemarks(' SO-1 ', '')).toBe('Reference: SO-1');
    expect(buildBatchRemark([line({ batch: ' ' })])).toBe('');
    expect(manualLine({ id: 'p1', productCode: 'A', description: 'B', uom: 'pcs', isSerialised: true }, true)).toMatchObject({ issueQty: '1', soQty: 0, serialised: true });
  });
});

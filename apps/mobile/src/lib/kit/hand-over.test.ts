import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { HAND_OVER, NOT_HERE_YET, PaperError, paperOf, paperProblem, whatsAppOf, type HandOverKind } from './hand-over';

const server = (file: string) => readFileSync(path.resolve(__dirname, '../../../../api/src', file), 'utf8').replace(/\r/g, '');
const kinds = Object.keys(HAND_OVER) as HandOverKind[];
const anybody = () => true;
const given = (status = 'POSTED') => ({ id: 'd-1', number: 'INV/26-27/4', status, version: '2026-12-31T10:00:00.000Z' });

/** The kinds of the shared route for PDFs, and the right that each of them asks for. */
const serverKinds = [...(/DOCUMENT_PDF_KINDS = \[([^\]]*)\]/.exec(server('common/pdf/document-pdf.types.ts'))?.[1] ?? '').matchAll(/'([a-z-]+)'/g)].map(([, kind]) => kind);
const rights = /READ_PERMISSION_BY_KIND[^{]*\{([^}]*)\}/.exec(server('common/pdf/document-pdf.service.ts'))?.[1] ?? '';
const rightOf = (kind: string) => new RegExp(`\\s'?${kind}'?:\\s*'([a-z_]+:[a-z]+)'`).exec(rights)?.[1];

/** The name of a kind in the address, for those that go through the shared route. */
const sharedKind = (kind: HandOverKind) => /^\/documents\/([a-z-]+)\/x\/pdf$/.exec(HAND_OVER[kind].path('x'))?.[1];

describe('the paper of a document', () => {
  it('has a line for every one that the server makes, and no other', () => {
    expect(serverKinds.length).toBeGreaterThan(8);
    expect(kinds.flatMap((kind) => sharedKind(kind) ?? []).filter((kind) => kind !== 'pos-bill').sort()).toEqual([...serverKinds].sort());
  });

  it('asks for the right that the server asks for', () => {
    for (const kind of kinds) {
      const shared = sharedKind(kind);
      if (shared && shared !== 'pos-bill') expect([kind, HAND_OVER[kind].right]).toEqual([kind, rightOf(shared)]);
    }
  });

  it('goes to the routes of their own for the others', () => {
    expect(server('modules/documents/documents.controller.ts')).toContain("@Get('pos-bill/:id/pdf')");
    const notes = server('modules/invoices/credit-notes.controller.ts');
    const route = notes.indexOf("@Get(':id/pdf')");
    expect(notes.slice(notes.lastIndexOf('@RequirePermission(', route), route)).toContain("@RequirePermission('shop:read')");
    expect(server('modules/eway-bills/eway-bills.controller.ts')).toContain("@Get(':id/pdf')");
  });

  it('is named after the document, and made anew once that is another one', () => {
    expect(paperOf('goods-receipt', given(), anybody)).toEqual({ url: '/documents/goods-receipt/d-1/pdf', filename: 'INV/26-27/4.pdf', version: '2026-12-31T10:00:00.000Z' });
    expect(paperOf('pos-bill', given('PAID'), anybody)?.filename).toBe('receipt-INV/26-27/4.pdf');
  });

  it('is not there without the right, nor for a draft or a void bill', () => {
    expect(paperOf('goods-receipt', given(), (right) => right === 'shop:read')).toBeNull();
    for (const status of ['DRAFT', 'VOID']) expect([paperOf('invoice', given(status), anybody), whatsAppOf('invoice', status)]).toEqual([null, null]);
    expect(paperOf('eway-bill', given('DRAFT'), anybody)).toBeNull();
    expect(paperOf('sales-order', { ...given(), id: '../x' }, anybody)).toBeNull();
  });
});

describe('on WhatsApp', () => {
  it('goes what the server can send', () => {
    const sends = server('modules/whatsapp-business/whatsapp-documents.controller.ts') + server('modules/whatsapp-business/document-whatsapp.service.ts');
    for (const kind of kinds) if (HAND_OVER[kind].whatsapp) expect(sends).toContain(`'${HAND_OVER[kind].whatsapp}'`);
    expect(kinds.filter((kind) => HAND_OVER[kind].whatsapp).sort()).toEqual(['invoice', 'payment', 'pos-bill', 'sales-order', 'sales-quotation']);
  });

  it('a cancelled order and a reversed receipt are only shared', () => {
    expect([whatsAppOf('sales-order', 'CONFIRMED'), whatsAppOf('sales-order', 'CANCELLED')]).toEqual(['sales-order', null]);
    expect([whatsAppOf('payment', 'RECEIVED'), whatsAppOf('payment', 'REVERSED')]).toEqual(['payment', null]);
    expect(paperOf('payment', given('REVERSED'), anybody)).not.toBeNull();
  });
});

it('says it plainly when an older server has no such paper', () => {
  expect(paperProblem(new PaperError('Not found. It may have been deleted.', 404, false))).toBe(NOT_HERE_YET);
  expect(paperProblem(new PaperError('Sales order not found', 404, true))).toBe('Sales order not found');
  expect(paperProblem(new PaperError('Missing permission', 403, true))).toBe('Missing permission');
});

import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { linkOf } from '@/lib/apps/manifest';
import { DRAFT_MAX_AGE_MS, draftKey } from '@/lib/form-draft';
import { filesIn, read, withoutComments } from '@/lib/kit/source-files';
import { formOf, LEFT_OFF, leftOffIn, MOST_LEFT_OFF, NOT_OFFERED, shownLeftOff, type LeftOff } from './left-off';

const ME = { id: 'u1', companyId: 'c1' };
const NOW = Date.parse('2027-01-02T10:00:00Z');
const MINUTE = 60_000;
const REQUEST = '3f2b8c1e-0a4d-4b7e-9c11-2d5e6f7a8b9c';
const draft = (minutesAgo: number, data: unknown = { shopId: 's1' }) => JSON.stringify({ v: 1, savedAt: NOW - minutesAgo * MINUTE, data });
const keyOf = (form: string, person: { id: string; companyId?: string | null } = ME) => draftKey(form, person) ?? '';
const found = (...entries: [string, string | null][]) => leftOffIn(entries, ME, NOW);
const all = { mayOpen: () => true, isReadOnly: false };

describe('a form that was left half typed', () => {
  it('has the page that brings it back, also when it is about one record', () => {
    const rows = found([keyOf('goods-receipt'), draft(3)], [keyOf('goods-receipt:order:po-7'), draft(2)], [keyOf('payment:customer:inv-1'), draft(1)], [keyOf('stock-count:c-9'), draft(4)], [keyOf('sales-order-edit:so-1'), draft(5)]);
    expect(rows.map(({ label, route }) => [label, route])).toEqual([
      ['Payment received', '/record-payment?side=customer&docId=inv-1'],
      ['Goods receipt for an order', '/goods-receipts/new?poId=po-7'],
      ['Goods receipt', '/goods-receipts/new'],
      ['Stock count', '/stock-count/c-9'],
      ['Change of a sales order', '/sales-orders/edit?id=so-1'],
    ]);
  });

  it('is that of this person in this company, and of nobody else', () => {
    const others = [keyOf('goods-issue', { ...ME, id: 'u2' }), keyOf('goods-issue', { ...ME, companyId: 'c2' }), keyOf('goods-issue', { id: 'u1', companyId: null }), 'save-once:c1:u1:goods-issue', 'working-shop:c1:u1', 'form-draft:c1:u1'];
    expect(others.map((key) => formOf(key, ME))).toEqual(others.map(() => null));
    expect([formOf(keyOf('goods-issue'), ME), formOf(keyOf('goods-issue'), null), formOf(keyOf('stock-count:c-9'), ME)]).toEqual(['goods-issue', null, 'stock-count:c-9']);
  });

  it('is also what an earlier version kept without the company, for somebody who has only this one', () => {
    const entries: [string, string | null][] = [['form-draft:goods-issue:u1', draft(1)], ['form-draft:credit-note:inv-1:u1', draft(2)], ['form-draft:goods-receipt:u1', draft(3)], [keyOf('goods-receipt'), draft(9)], ['form-draft:c2:damage-new:u1', draft(1)], ['form-draft:product-new:u2', draft(1)]];
    const of = (isInOneCompany: boolean) => leftOffIn(entries, { ...ME, isInOneCompany }, NOW).map(({ route, savedAt }) => [route, (NOW - savedAt) / MINUTE]);
    // The form opens with the one of the company where there are two.
    expect(of(true)).toEqual([['/goods-issues/new', 1], ['/credit-notes/new?invoiceId=inv-1', 2], ['/goods-receipts/new', 9]]);
    expect(of(false)).toEqual([['/goods-receipts/new', 9]]);
  });

  it('is gone after a week, as the form would not bring it back either, and when it cannot be read', () => {
    const week = DRAFT_MAX_AGE_MS / MINUTE;
    expect(found([keyOf('goods-issue'), draft(week - 1)], [keyOf('goods-receipt'), draft(week + 1)], [keyOf('damage-new'), '{'], [keyOf('product-new'), null], [keyOf('invoice-new'), '{"v":2}'])).toEqual([expect.objectContaining({ form: 'goods-issue' })]);
  });

  it('is no old sale of the till: that is thrown away as the till opens', () => {
    expect(found([keyOf('pos-sale'), draft(1, { editedAt: NOW - DRAFT_MAX_AGE_MS - MINUTE })])).toEqual([]);
    expect(found([keyOf('pos-sale'), draft(1, { editedAt: NOW - MINUTE })])).toHaveLength(1);
  });

  it('is not one that stands elsewhere, or that this version does not know', () => {
    expect(found([keyOf('goods-receipt:queued:q1'), draft(1)], [keyOf('comment:invoices:i1'), draft(1)], [keyOf('toString'), draft(1)], [keyOf('something-new'), draft(1)], [keyOf('sales-order-edit:../settings'), draft(1)])).toEqual([]);
  });
});

describe('what a Home shows of them', () => {
  const one = (form: string, at: number): LeftOff => ({ key: form, form, label: form, savedAt: at, route: '/' });
  const forms = (rows: LeftOff[]) => rows.map(({ form }) => form);
  const many = [one('invoice-new', 5), one('goods-issue', 4), one('customer-new', 3), one('damage-new', 2), one('product-new', 1)];

  it('is the newest few of its own app: bills and payments stand in Accounting only', () => {
    expect(MOST_LEFT_OFF).toBe(3);
    expect([forms(shownLeftOff(many, 'inventory', all)), forms(shownLeftOff(many, 'accounting', all))]).toEqual([['goods-issue', 'customer-new', 'damage-new'], ['invoice-new', 'customer-new']]);
  });

  it('is what opens for this person', () => {
    expect(forms(shownLeftOff(many, 'inventory', { ...all, mayOpen: (link, rights) => link === 'products' && rights.includes('product:write') }))).toEqual(['product-new']);
  });

  it('is nothing once the plan has ended, as no form could save it', () => {
    expect(shownLeftOff(many, 'inventory', { ...all, isReadOnly: true })).toEqual([]);
  });

  it('names a link and a page that are there', () => {
    const pages = path.resolve(__dirname, '../../../app/(app)');
    const problems = Object.entries(LEFT_OFF).flatMap(([name, { link, apps, page }]) => {
      const at = page('', { rfqId: REQUEST }) ?? '';
      const file = at.split('?')[0].replace(/^\/|\/$/g, '');
      const isThere = ['', '(tabs)/'].some((folder) => [`${file}.tsx`, `${file}/index.tsx`].some((end) => existsSync(path.join(pages, folder, end))));
      const isInOwnApp = apps.includes('accounting') || !['invoices', 'payments', 'supplier-bills', 'supplier-payments', 'accounting'].includes(linkOf(link)?.module ?? '') || link === 'pos';
      return [...(linkOf(link) ? [] : [`${name}: no link ${link}`]), ...(isThere ? [] : [`${name}: no page at ${at}`]), ...(isInOwnApp ? [] : [`${name}: money on the Home of Inventory`])];
    });
    expect(problems).toEqual([]);
  });
});

/** The hooks that keep what is typed. */
const KEEPERS = /\b(?:useCreateForm|useEditForm|useQueueForm|useFormDraft)(?:<|\()/;
/** Where the name of a form is written down. `form: formOf(id)` stands beside `const formOf = …`, and a correction beside the form that it is made of. */
const NAMES = [/\bform: (?:\w+ \? )?(['`])([a-z][^'`]*)\1(?: : '([^']+)')?/g, /\bconst (?:formOf|draftName) = (?:\([^)]*\) => )?(['`])([a-z][^'`]*)\1/g, /\bdraftKey\((['`])([a-z][^'`]*)\1/g, /\bdraft: (['`])([a-z][^'`]*)\1/g];
/** "payment:${side}:${docId}" is the form "payment:" with whatever follows. */
const upToId = (name: string) => name.split('${')[0];

describe('an order from a supplier quote', () => {
  const QUOTE = '5a1c7d3e-2b6f-4c8a-8d22-7e9f0a1b2c3d';
  const kept = (data: unknown) => leftOffIn([[keyOf(`purchase-order-quote:${QUOTE}`), draft(1, data)]], ME, NOW).map(({ route }) => route);
  it('opens by its quote and the request that stands in it, and is left out without that', () => {
    expect(kept({ rfqId: REQUEST })).toEqual([`/purchase-orders/from-quote?requestId=${REQUEST}&quoteId=${QUOTE}`]);
    expect([kept({ shopId: 's1' }), kept({ rfqId: '../elsewhere' })]).toEqual([[], []]);
  });
});

describe('the forms of the app', () => {
  it('stand all in one of the two tables, so that none is left half typed and not found again', () => {
    const files = [...filesIn('app'), ...filesIn('src/components')].filter((file) => KEEPERS.test(withoutComments(read(file))));
    expect(files.length).toBeGreaterThan(35);
    const known = [...Object.keys(LEFT_OFF), ...Object.keys(NOT_OFFERED)];
    const missing = files.flatMap((file) => {
      const source = withoutComments(read(file));
      const names = NAMES.flatMap((pattern) => [...source.matchAll(pattern)].flatMap(([, , name, other]) => (other ? [name, other] : [name]))).map(upToId);
      // The receipts and issues have several, and choose between them.
      const several = [...source.matchAll(/(['`])((?:goods-receipt|goods-issue)(?::[^'`]*)?)\1/g)].map(([, , name]) => upToId(name));
      const own = [...new Set([...names, ...several])];
      if (own.length === 0 && !/\$\{kind\}-quick|quickProductForm/.test(source)) return [`${file}: the name of its form was not found`];
      return own.filter((name) => !known.some((one) => one === name || (name.endsWith(':') && one.startsWith(name)))).map((name) => `${file}: ${name}`);
    });
    expect(missing).toEqual([]);
  });
});

import type { Page } from '@playwright/test';
import { BANK_CODE, expect, open, ownerApi, pick, saves, test, today, type Account, type OwnerApi } from './support';

/**
 * The rules behind the screens: what the books refuse, what they keep, and whether the figures still agree after it.
 * Anything a test switches off or locks, it switches back.
 */

const run = String(Date.now()).slice(-6);

type Line = { accountId: string; debit?: number; credit?: number; shopId?: string };
type Entry = { id: string; status: string; totalDebit: string; entryNumber: string };

async function books(api: OwnerApi) {
  const accounts = await api.get<Account[]>('/accounting/accounts');
  const [shop] = await api.get<{ id: string }[]>('/shops');
  const by = (key: string) => accounts.find((a) => a.templateKey === key)!.id;
  return {
    accounts,
    shopId: shop.id,
    cost: by('cost_of_goods_sold'),
    debtors: by('debtors'),
    creditors: by('creditors'),
    bank: accounts.find((a) => a.code === BANK_CODE)!.id,
  };
}

const journal = (lines: Line[], remarks?: string, postingDate = today()) => ({ entryType: 'JOURNAL', postingDate, remarks, lines });

test('a journal the books cannot take is refused', async ({ request }) => {
  const api = await ownerApi(request);
  const b = await books(api);
  const refused = async (why: string, lines: Line[], message?: RegExp) => {
    const draft = await api.refusal('POST', '/accounting/journal-entries', journal(lines));
    expect(draft.status, `${why}: ${draft.text}`).toBe(400);
    if (message) expect(draft.text, why).toMatch(message);
  };
  await refused('one line', [{ accountId: b.cost, debit: 10, shopId: b.shopId }]);
  await refused('both sides on one line', [{ accountId: b.cost, debit: 10, credit: 10, shopId: b.shopId }, { accountId: b.bank, credit: 10, shopId: b.shopId }]);
  await refused('receivable without a customer', [{ accountId: b.debtors, debit: 10, shopId: b.shopId }, { accountId: b.bank, credit: 10, shopId: b.shopId }], /customer|party/i);
  await refused('payable without a supplier', [{ accountId: b.creditors, credit: 10, shopId: b.shopId }, { accountId: b.bank, debit: 10, shopId: b.shopId }], /supplier|party/i);
  await refused('expense without a shop', [{ accountId: b.cost, debit: 10 }, { accountId: b.bank, credit: 10 }], /shop/i);
  await refused('negative amount', [{ accountId: b.cost, debit: -10, shopId: b.shopId }, { accountId: b.bank, credit: -10, shopId: b.shopId }]);
});

test('a very large amount is kept to the paisa, and a draft can be deleted', async ({ request }) => {
  const api = await ownerApi(request);
  const b = await books(api);
  const entry = await api.post<Entry>('/accounting/journal-entries', journal([{ accountId: b.cost, debit: 999999999.99, shopId: b.shopId }, { accountId: b.bank, credit: 999999999.99, shopId: b.shopId }]));
  expect(entry.status).toBe('DRAFT');
  expect(entry.totalDebit).toBe('999999999.99');
  expect((await api.refusal('DELETE', `/accounting/journal-entries/${entry.id}`)).status).toBeLessThan(300);
  expect((await api.refusal('GET', `/accounting/journal-entries/${entry.id}`)).status).toBe(404);
});

test('a posted entry cannot be edited or deleted', async ({ request }) => {
  const api = await ownerApi(request);
  const b = await books(api);
  const lines = [{ accountId: b.cost, debit: 7, shopId: b.shopId }, { accountId: b.bank, credit: 7, shopId: b.shopId }];
  const entry = await api.post<Entry>('/accounting/journal-entries', journal(lines));
  await api.post(`/accounting/journal-entries/${entry.id}/submit`);
  expect((await api.refusal('PUT', `/accounting/journal-entries/${entry.id}`, journal(lines))).status).toBe(409);
  expect((await api.refusal('DELETE', `/accounting/journal-entries/${entry.id}`)).status).toBe(409);
});

test('a double click on Post makes one entry, and the list finds it', async ({ page, request }) => {
  const remarks = `Double click ${run}`;
  await open(page, '/accounting/journals/new');
  await pick(page, 'Line 1 account', /Cost of Goods/);
  await pick(page, 'Line 1 shop', 1);
  await pick(page, 'Line 2 account', /1121/);
  await pick(page, 'Line 2 shop', 1);
  await page.getByLabel('Line 1 debit', { exact: true }).fill('123');
  await page.getByLabel('Line 2 credit', { exact: true }).fill('123');
  await page.getByLabel('Remarks', { exact: true }).first().fill(remarks);
  await saves(page, () => page.getByRole('button', { name: 'Post', exact: true }).dblclick());

  const api = await ownerApi(request);
  const { rows: entries } = await api.get<{ rows: Entry[] }>(`/accounting/journal-entries?page=1&q=${encodeURIComponent(remarks)}`);
  expect(entries).toHaveLength(1);
  expect(entries[0].status).toBe('POSTED');

  await open(page, '/accounting/journals');
  await page.getByLabel('Search journal entries').fill(remarks);
  await expect(page.locator('tbody tr')).toHaveCount(1);
  await expect(page.locator('tbody tr')).toContainText(entries[0].entryNumber);
});

test('an account keeps its history through a new name and being switched off', async ({ page, request }) => {
  const api = await ownerApi(request);
  const b = await books(api);
  // A group made now, and a ledger inside it.
  const expenses = b.accounts.find((a) => a.isGroup && a.rootType === 'EXPENSE')!;
  const group = await api.post<Account>('/accounting/accounts', { parentId: expenses.id, code: `G${run}`, name: `Test group ${run}`, isGroup: true });
  const ledger = await api.post<Account>('/accounting/accounts', { parentId: group.id, code: `L${run}`, name: `Test ledger ${run}` });
  const entry = await api.post<Entry>('/accounting/journal-entries', journal([{ accountId: ledger.id, debit: 55.5, shopId: b.shopId }, { accountId: b.bank, credit: 55.5, shopId: b.shopId }]));
  await api.post(`/accounting/journal-entries/${entry.id}/submit`);

  await api.patch(`/accounting/accounts/${ledger.id}`, { name: `Renamed ledger ${run}` });
  await open(page, `/accounting/reports/general-ledger?accountId=${ledger.id}`);
  await expect(page.getByRole('main')).toContainText(`Renamed ledger ${run}`);
  await expect(page.getByRole('main')).toContainText('55.50');

  // A group with a working ledger in it stays on.
  expect((await api.refusal('PATCH', `/accounting/accounts/${group.id}`, { isActive: false })).status).toBe(400);
  // Switched off, the ledger takes nothing new and its balance stays in the trial balance.
  await api.patch(`/accounting/accounts/${ledger.id}`, { isActive: false });
  const again = await api.refusal('POST', '/accounting/journal-entries', journal([{ accountId: ledger.id, debit: 1, shopId: b.shopId }, { accountId: b.bank, credit: 1, shopId: b.shopId }]));
  expect(again.status, again.text).toBe(400);
  const tb = await api.get<{ balanced: boolean; rows: { name: string; closing: { debit: string } }[] }>('/accounting/reports/trial-balance');
  expect(tb.balanced).toBe(true);
  expect(tb.rows.find((r) => r.name === `Renamed ledger ${run}`)?.closing.debit).toBe('55.50');
});

type Period = { id: string; name: string; status: string; startDate: string };
type Year = { periods: Period[] };

const periods = async (api: OwnerApi) => (await api.get<Year[]>('/accounting/fiscal-years')).flatMap((y) => y.periods).sort((a, b) => a.startDate.localeCompare(b.startDate));

test('a locked month takes nothing until it is reopened', async ({ request }) => {
  const api = await ownerApi(request);
  const b = await books(api);
  const later = (await periods(api)).find((p) => p.startDate.slice(0, 10) > today() && p.status === 'OPEN')!;
  const entry = journal([{ accountId: b.cost, debit: 3, shopId: b.shopId }, { accountId: b.bank, credit: 3, shopId: b.shopId }], 'Next month', later.startDate.slice(0, 10));
  await api.patch(`/accounting/periods/${later.id}`, { status: 'LOCKED' });
  try {
    const draft = await api.refusal('POST', '/accounting/journal-entries', entry);
    const id = draft.status < 300 ? (JSON.parse(draft.text) as { data: Entry }).data.id : null;
    const posted = id ? await api.refusal('POST', `/accounting/journal-entries/${id}/submit`, {}) : draft;
    expect(posted.status, posted.text).toBeGreaterThanOrEqual(400);
    expect(posted.text).toMatch(/locked|closed/i);
    if (id) await api.refusal('DELETE', `/accounting/journal-entries/${id}`);
  } finally {
    await api.patch(`/accounting/periods/${later.id}`, { status: 'OPEN' });
  }
  const reopened = await api.post<Entry>('/accounting/journal-entries', entry);
  await api.post(`/accounting/journal-entries/${reopened.id}/submit`);
  await api.post(`/accounting/journal-entries/${reopened.id}/cancel`, { reason: 'Test' });
});

test('locking up to a month locks all the earlier ones', async ({ page, request }) => {
  const api = await ownerApi(request);
  const [first, second, third] = await periods(api);
  await open(page, '/accounting/fiscal-years');
  await pick(page, 'Lock through', new RegExp(third.name));
  try {
    await saves(page, () => page.getByRole('button', { name: 'Lock periods' }).click());
    const after = await periods(api);
    expect(after.slice(0, 3).map((p) => p.status)).toEqual(['LOCKED', 'LOCKED', 'LOCKED']);
    expect(after[3].status).toBe('OPEN');
  } finally {
    for (const period of [first, second, third]) await api.patch(`/accounting/periods/${period.id}`, { status: 'OPEN' });
  }
});

test('each fiscal year has twelve months', async ({ request }) => {
  const api = await ownerApi(request);
  for (const year of await api.get<Year[]>('/accounting/fiscal-years')) expect(year.periods).toHaveLength(12);
});

test('oldest first fills the oldest invoice first', async ({ page, request }) => {
  const api = await ownerApi(request);
  const b = await books(api);
  const customer = await api.post<{ id: string }>('/customers', { customerName: `Oldest first ${run}`, shopId: b.shopId });
  const invoice = (unitPrice: number) => api.post('/invoices', { customerId: customer.id, shopId: b.shopId, invoiceDate: today(), items: [{ description: 'Service', quantity: 1, unitPrice, gstRate: 0 }] });
  await invoice(1000);
  await invoice(2000);
  await open(page, '/accounting/payment-entries/new');
  await pick(page, 'Customer', new RegExp(`Oldest first ${run}`));
  await page.getByLabel('Amount', { exact: true }).fill('1500');
  await page.getByRole('button', { name: 'Allocate oldest first' }).click();
  const boxes = page.getByTestId('allocation-table').locator('tbody input');
  await expect(boxes).toHaveCount(2);
  await expect(boxes.nth(0)).toHaveValue(/^1000(\.00)?$/);
  await expect(boxes.nth(1)).toHaveValue(/^500(\.00)?$/);

  // More than an invoice has open cannot be allocated to it.
  await boxes.nth(0).fill('1200');
  await expect(page.getByText('An allocation is more than that document has open.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Record receipt' })).toBeDisabled();
});

test('the party balances report agrees with the aging report', async ({ request }) => {
  const api = await ownerApi(request);
  const b = await books(api);
  // Parties of their own: documents older than the books are in the aging report but not in the ledger.
  const customer = await api.post<{ id: string }>('/customers', { customerName: `Balances ${run}`, shopId: b.shopId });
  await api.post('/invoices', { customerId: customer.id, shopId: b.shopId, invoiceDate: today(), items: [{ description: 'Service', quantity: 1, unitPrice: 1234.56, gstRate: 0 }] });
  const supplier = await api.post<{ id: string }>('/suppliers', { supplierName: `Balances supplier ${run}` });
  await api.post('/supplier-bills', { supplierId: supplier.id, shopId: b.shopId, billDate: today(), supplierInvoiceNumber: `B-${run}`, items: [{ description: 'Rent', accountId: b.cost, quantity: 1, unitCost: 765.43, gstRate: 0 }] });

  for (const [side, partyType, partyId, amount] of [['RECEIVABLE', 'CUSTOMER', customer.id, 1234.56], ['PAYABLE', 'SUPPLIER', supplier.id, 765.43]] as const) {
    type Rows<T> = { rows: ({ partyId: string } & T)[] };
    const aging = (await api.get<Rows<{ net: string }>>(`/accounting/reports/aging?side=${side}`)).rows.find((r) => r.partyId === partyId)!;
    const balance = (await api.get<Rows<{ closing: string }>>(`/accounting/reports/party-summary?side=${side}`)).rows.find((r) => r.partyId === partyId)!;
    const ledger = await api.get<{ closingBalance: string }>(`/accounting/reports/party-ledger?partyType=${partyType}&partyId=${partyId}`);
    for (const figure of [aging.net, balance.closing, ledger.closingBalance]) expect(Math.abs(Number(figure)), `${side} ${figure}`).toBeCloseTo(amount, 2);
  }
});

test('every ledger closes at the figure the trial balance shows', async ({ request }) => {
  const api = await ownerApi(request);
  const accounts = await api.get<Account[]>('/accounting/accounts');
  const tb = await api.get<{ rows: { code: string; closing: { debit: string; credit: string } }[] }>('/accounting/reports/trial-balance');
  expect(tb.rows.length).toBeGreaterThan(0);
  for (const row of tb.rows) {
    const account = accounts.find((a) => a.code === row.code);
    if (!account || account.isGroup) continue;
    const ledger = await api.get<{ closingBalance: string }>(`/accounting/reports/general-ledger?accountId=${account.id}`);
    expect(Math.abs(Number(ledger.closingBalance)), row.code).toBeCloseTo(Math.abs(Number(row.closing.debit) - Number(row.closing.credit)), 2);
  }
});

test('amounts are grouped the Indian way', async ({ page, request }) => {
  const api = await ownerApi(request);
  const b = await books(api);
  const account = await api.post<Account>('/accounting/accounts', { parentId: b.accounts.find((a) => a.isGroup && a.rootType === 'EXPENSE')!.id, code: `K${run}`, name: `Lakhs ${run}` });
  const entry = await api.post<Entry>('/accounting/journal-entries', journal([{ accountId: account.id, debit: 154925, shopId: b.shopId }, { accountId: b.bank, credit: 154925, shopId: b.shopId }]));
  await api.post(`/accounting/journal-entries/${entry.id}/submit`);
  try {
    await open(page, '/accounting/reports/trial-balance');
    await expect(page.locator('tr', { hasText: `Lakhs ${run}` })).toContainText('1,54,925.00');
  } finally {
    await api.post(`/accounting/journal-entries/${entry.id}/cancel`, { reason: 'Test' });
  }
});

const field = (page: Page, name: string) => page.getByLabel(name, { exact: true }).first();

test('payment terms that do not add to 100% cannot be saved', async ({ page }) => {
  await open(page, '/accounting/payment-terms');
  await page.getByRole('button', { name: 'New terms' }).click();
  await field(page, 'Terms name').fill(`Short ${run}`);
  await field(page, 'Line 1 portion').fill('60');
  await expect(page.getByTestId('terms-editor').getByRole('button', { name: /^(save|add|create)( terms)?$/i })).toBeDisabled();
});

test('a payment mode switched off is no longer offered', async ({ page, request }) => {
  const api = await ownerApi(request);
  const mode = await api.post<{ id: string }>('/accounting/modes-of-payment', { name: `Wallet ${run}`, type: 'GENERAL' });
  await open(page, '/accounting/payment-entries/new');
  await field(page, 'Method').click();
  await expect(page.getByRole('option', { name: `Wallet ${run}` })).toBeVisible();
  await api.refusal('PUT', `/accounting/modes-of-payment/${mode.id}`, { name: `Wallet ${run}`, type: 'GENERAL', isActive: false });
  await open(page, '/accounting/payment-entries/new');
  await field(page, 'Method').click();
  // Cash first, so that an empty list cannot pass.
  await expect(page.getByRole('option', { name: 'Cash', exact: true })).toBeVisible();
  await expect(page.getByRole('option', { name: `Wallet ${run}` })).toHaveCount(0);
});

test('a wrong IFSC is refused in plain words', async ({ page, problems }) => {
  problems.allow(/400 POST .*\/bank-accounts/);
  await open(page, '/accounting/banking');
  await page.getByRole('button', { name: 'New bank account' }).click();
  await field(page, 'Bank name').fill('Test Bank');
  await field(page, 'Account number').fill(`9${run}`);
  await field(page, 'IFSC').fill('BADCODE');
  await page.getByRole('button', { name: 'Add bank account' }).click();
  await expect(page.locator('[data-sonner-toast]').filter({ hasText: 'is not an IFSC' })).toBeVisible();
});

test('a file that is not a statement imports nothing', async ({ page, problems }) => {
  problems.allow(/400 POST .*\/statements/);
  await open(page, '/accounting/banking');
  await field(page, 'Statement file').setInputFiles({ name: 'notes.csv', mimeType: 'text/csv', buffer: Buffer.from('hello\nthis is not a bank statement\n') });
  await expect(page.getByTestId('statement-preview').or(page.locator('[data-sonner-toast]')).first()).toBeVisible();
  await expect(page.getByRole('button', { name: /^import/i }).filter({ hasText: /\d/ })).toHaveCount(0);
});

test('a guarantee cannot expire before it is issued', async ({ request }) => {
  const api = await ownerApi(request);
  const refused = await api.refusal('POST', '/accounting/bank-guarantees', { kind: 'GIVEN', guaranteeNumber: `BAD-${run}`, bankName: 'HDFC Bank', beneficiary: 'State PWD', amount: 100, issueDate: '2027-02-01', expiryDate: '2027-01-01' });
  expect(refused.status, refused.text).toBe(400);
});

test('pasted exchange rates with a bad row save none', async ({ page }) => {
  await open(page, '/accounting/exchange-rates');
  await page.getByRole('button', { name: 'Enter a rate' }).click();
  await page.getByText('Paste several rates').click();
  await page.getByLabel('Pasted rates').fill(`USD, ${today()}, 83.1\nEUR, not-a-date, abc`);
  await expect(page.getByRole('button', { name: /^(save|import|add)/i }).last()).toBeDisabled();
});

test('a report download has its columns', async ({ page }) => {
  await open(page, '/accounting/reports/bank-clearance');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download CSV' }).click()]);
  expect(download.suggestedFilename()).toMatch(/\.csv$/);
  const chunks: Buffer[] = [];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk as Buffer);
  const [header] = Buffer.concat(chunks).toString('utf8').split('\n');
  expect(header).toMatch(/date/i);
  expect(header.split(',').length).toBeGreaterThan(2);
});

test('deleting a draft asks first', async ({ page, request, problems }) => {
  const api = await ownerApi(request);
  const b = await books(api);
  const entry = await api.post<Entry>('/accounting/journal-entries', journal([{ accountId: b.cost, debit: 4, shopId: b.shopId }, { accountId: b.bank, credit: 4, shopId: b.shopId }]));
  await open(page, `/accounting/journals/${entry.id}`);
  await page.getByRole('button', { name: 'Delete draft' }).click();
  const dialog = page.getByRole('alertdialog');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  expect((await api.refusal('GET', `/accounting/journal-entries/${entry.id}`)).status).toBe(200);
  await page.getByRole('button', { name: 'Delete draft' }).click();
  await dialog.getByRole('button', { name: 'Delete draft' }).click();
  await expect(page.locator('[data-sonner-toast]').filter({ hasText: `${entry.entryNumber} deleted` })).toBeVisible();
  await expect(page).toHaveURL(/\/accounting\/journals$/);
  expect((await api.refusal('GET', `/accounting/journal-entries/${entry.id}`)).status).toBe(404);
  // Nothing on the way out asked for the deleted entry.
  expect(problems.list).toEqual([]);
});

import { describe, expect, it } from 'vitest';
import { afterTapWords, countLabel, isQuiet, linkedChat, needsWorkspaceSwitch, notificationRoute, phoneRouteFor, PREFERENCE_GROUPS, preferenceGroups, priorityLabel, priorityTone, PUSH_ASK_AGAIN_MS, pushReason, pushFromElsewhere, pushTarget, recordRoute, shouldExplainPush, toPreferences } from './notification-rules';

const ID = '3f2b8c1e-0a4d-4b7e-9c11-2d5e6f7a8b9c';

describe('Notifications inbox on the phone (mobile P13)', () => {
  it('opens the matching phone screen for the server’s path', () => {
    expect(phoneRouteFor(`/goods-receipts/${ID}`)).toBe(`/goods-receipts/${ID}`);
    expect(phoneRouteFor(`/purchase-orders/${ID}`)).toBe(`/purchase-orders/${ID}`);
    expect(phoneRouteFor(`/products/${ID}`)).toBe(`/products/${ID}`);
    expect(phoneRouteFor('/invoices')).toBe('/invoices');
    expect(phoneRouteFor(`/invoices/${ID}?tab=lines`)).toBe(`/invoices/${ID}`);
  });

  it('opens an approval’s own page (P14)', () => {
    expect(phoneRouteFor(`/approvals/${ID}`)).toBe(`/approvals/${ID}`);
    expect(phoneRouteFor('/approvals')).toBe('/approvals');
  });

  it('opens the support chat for a "SoftDigit support replied" notification (release 9 follow-up)', () => {
    expect(phoneRouteFor('/support')).toBe('/support');
    expect(phoneRouteFor(`/support/${ID}`)).toBe('/support');
  });

  it('opens what waits in HR, and leaves an HR page the phone does not have yet to the website', () => {
    expect(phoneRouteFor('/hr/approvals?for=owner')).toBe('/hr/approvals?for=owner');
    expect(pushTarget({ notificationId: ID, companyId: 'co-1', deepLink: '/hr/approvals' }).route).toBe('/hr/approvals');
    expect(phoneRouteFor(`/hr/employees/${ID}?tab=history`)).toBe(`/hr/history?person=${ID}`);
    expect(phoneRouteFor('/hr/history?from=2026-12-24&to=2026-12-24')).toBe('/hr/history?from=2026-12-24&to=2026-12-24');
    // The run of a month is there as /hr/payroll/runs/2026-12, so this one has no page anywhere.
    const deepLink = '/hr/payroll/runs';
    expect(notificationRoute({ deepLink })).toBeNull();
    expect(afterTapWords(pushTarget({ notificationId: ID, deepLink }).route, null)).toBe('Opens on the website.');
  });

  it('opens the record of a notice of the CRM', () => {
    expect(pushTarget({ notificationId: ID, companyId: 'co-1', deepLink: `/crm/leads/${ID}`, referenceType: 'crm_lead', referenceId: ID }).route).toBe(`/crm/lead?id=${ID}`);
    expect(notificationRoute({ deepLink: '/crm/my-day?view=tasks', referenceType: 'crm_task', referenceId: ID })).toBe('/crm/tasks');
    expect(notificationRoute({ deepLink: `/crm/inbox/${ID}`, referenceType: 'crm_period', referenceId: ID })).toBe(`/crm/chat?id=${ID}`);
  });

  it('opens the chat with Ask AI that a notice is about', () => {
    const notice = { deepLink: `/?assistant=${ID}`, referenceType: 'AssistantChat', referenceId: ID };
    const route = notificationRoute(notice);
    expect(route && linkedChat(route)).toBe(ID);
    expect(pushTarget({ notificationId: ID, companyId: 'co-1', ...notice }).route).toBe(route);
    expect(afterTapWords(route, null)).toBeNull();
    for (const deepLink of ['/?assistant=', '/?assistant=../settings', '/?assistants=c1', '/', `https://evil.example/?assistant=${ID}`]) expect(phoneRouteFor(deepLink)).toBeNull();
    expect(linkedChat('/assistant')).toBeNull();
    expect(linkedChat(`/invoices/${ID}`)).toBeNull();
  });

  it('opens the chat also when only the record is named', () => {
    expect(recordRoute('AssistantChat', ID)).toBe(`/assistant?chat=${ID}`);
    for (const id of ['../settings', '', 42, undefined]) expect(recordRoute('AssistantChat', id)).toBeNull();
  });

  it('makes no sound for the chat that is on the screen', () => {
    const push = { notificationId: ID, companyId: 'co-1', deepLink: `/?assistant=${ID}`, referenceType: 'AssistantChat', referenceId: ID };
    const inFront = { chatId: ID, companyId: 'co-1' };
    expect(isQuiet(push, inFront)).toBe(true);
    expect(isQuiet(push, null)).toBe(false);
    expect(isQuiet(push, { ...inFront, chatId: 'another' })).toBe(false);
    expect(isQuiet({ ...push, companyId: 'co-2' }, inFront)).toBe(false);
    expect(isQuiet({ notificationId: ID, companyId: 'co-1', deepLink: `/invoices/${ID}` }, inFront)).toBe(false);
    expect(isQuiet(undefined, inFront)).toBe(false);
  });

  it('opens the list of what is low, and not the first product of it', () => {
    const route = `/low-stock?shop=${ID}`;
    const notice = { deepLink: `/reports?tab=low-stock&shopId=${ID}`, referenceType: 'product', referenceId: ID };
    expect(notificationRoute(notice)).toBe(route);
    expect(pushTarget({ notificationId: ID, ...notice }).route).toBe(route);
    expect(phoneRouteFor('/reports?shopId=s1&tab=low-stock')).toBe('/low-stock?shop=s1');
    // Without a shop, or with a strange one, it is still the list.
    for (const deepLink of ['/reports?tab=low-stock', '/reports?tab=low-stock&shopId=../settings']) expect(notificationRoute({ ...notice, deepLink })).toBe('/low-stock');
    // No other tab of the reports is opened by a link, so the record is.
    expect(phoneRouteFor('/reports?tab=dead-stock')).toBeNull();
    expect(notificationRoute({ ...notice, deepLink: '/reports?tab=dead-stock' })).toBe(`/products/${ID}`);
  });

  it('opens the quote request when a supplier has answered', () => {
    const notice = { deepLink: `/rfqs/${ID}`, referenceType: 'rfq', referenceId: ID };
    expect(notificationRoute(notice)).toBe(`/supplier-quotes/${ID}`);
    expect(notificationRoute({ ...notice, deepLink: '/rfqs' })).toBe(`/supplier-quotes/${ID}`);
    expect(phoneRouteFor('/rfqs')).toBe('/supplier-quotes');
  });

  it('stays on the inbox for paths the phone does not have, or that look wrong', () => {
    expect(phoneRouteFor('/accounting/fiscal-years')).toBeNull();
    expect(phoneRouteFor('/goods-receipts/../settings')).toBeNull();
    expect(phoneRouteFor('/goods-receipts/a b')).toBeNull();
    expect(phoneRouteFor('https://evil.example/goods-receipts/1')).toBeNull();
    expect(phoneRouteFor('')).toBeNull();
    expect(phoneRouteFor(null)).toBeNull();
  });

  it('reads a tapped push: which notification, which workspace, where to go', () => {
    expect(pushTarget({ notificationId: ID, companyId: 'co-1', deepLink: `/goods-receipts/${ID}` })).toEqual({ notificationId: ID, companyId: 'co-1', route: `/goods-receipts/${ID}` });
    expect(pushTarget({ notificationId: 'not valid!', deepLink: 42 })).toEqual({ notificationId: null, companyId: null, route: null });
    expect(pushTarget(undefined)).toEqual({ notificationId: null, companyId: null, route: null });
  });

  it('switches workspace only for a push from another one', () => {
    const t = pushTarget({ notificationId: ID, companyId: 'co-2' });
    expect(needsWorkspaceSwitch(t, 'co-1')).toBe(true);
    expect(needsWorkspaceSwitch(t, 'co-2')).toBe(false);
    expect(needsWorkspaceSwitch(pushTarget({ notificationId: ID }), 'co-1')).toBe(false);
  });

  it('opens the record a notification is about when the link names none', () => {
    expect(recordRoute('product', ID)).toBe(`/products/${ID}`);
    expect(recordRoute('PRODUCT', ID)).toBe(`/products/${ID}`);
    expect(recordRoute('invoice', ID)).toBe(`/invoices/${ID}`);
    expect(recordRoute('purchase_order', ID)).toBe(`/purchase-orders/${ID}`);
    expect(recordRoute('goods_receipt', ID)).toBe(`/goods-receipts/${ID}`);
    expect(recordRoute('approval', ID)).toBe(`/approvals/${ID}`);
    expect(recordRoute('WhatsAppDevice', ID)).toBe('/settings/security');
    expect(recordRoute('rfq', ID)).toBe(`/supplier-quotes/${ID}`);
    expect(recordRoute('contract', ID)).toBeNull();
    expect(recordRoute('toString', ID)).toBeNull();
    expect(recordRoute('product', '../settings')).toBeNull();
    expect(recordRoute(undefined, ID)).toBeNull();
    expect(pushTarget({ notificationId: ID, referenceType: 'purchase_order', referenceId: ID }).route).toBe(`/purchase-orders/${ID}`);
    // A link to a list gives way to the record; a link to a record wins over the record named.
    expect(notificationRoute({ deepLink: '/invoices', referenceType: 'invoice', referenceId: ID })).toBe(`/invoices/${ID}`);
    expect(notificationRoute({ deepLink: '/invoices' })).toBe('/invoices');
    expect(notificationRoute({ deepLink: `/approvals/${ID}`, referenceType: 'PURCHASE_ORDER', referenceId: ID })).toBe(`/approvals/${ID}`);
    expect(notificationRoute({ deepLink: '/contracts', referenceType: 'contract', referenceId: ID })).toBeNull();
    expect(notificationRoute(null)).toBeNull();
  });

  it('says what a tap did, and never just clears the dot', () => {
    expect(afterTapWords(`/invoices/${ID}`, null)).toBeNull();
    expect(afterTapWords(null, null)).toBe('Opens on the website.');
    expect(afterTapWords(`/invoices/${ID}`, 'North Traders')).toBe('Now in North Traders.');
    expect(afterTapWords(null, 'North Traders')).toBe('Now in North Traders. Opens on the website.');
  });

  it('does not look for another workspace’s record in the open one', () => {
    const t = pushTarget({ notificationId: ID, companyId: 'co-2' });
    expect(pushFromElsewhere(t, 'co-1', [{ companyId: 'co-1' }])).toBe(true);
    expect(pushFromElsewhere(t, 'co-1', [{ companyId: 'co-1' }, { companyId: 'co-2' }])).toBe(false);
    expect(pushFromElsewhere(t, 'co-2', [{ companyId: 'co-2' }])).toBe(false);
    expect(pushFromElsewhere(t, 'co-1', undefined)).toBe(false);
  });

  it('says why before the permission question, and waits after "Not now"', () => {
    const now = 1_000_000_000_000;
    expect(shouldExplainPush({ granted: false, canAskAgain: true }, null, now)).toBe(true);
    expect(shouldExplainPush({ granted: true, canAskAgain: true }, null, now)).toBe(false);
    expect(shouldExplainPush({ granted: false, canAskAgain: false }, null, now)).toBe(false);
    expect(shouldExplainPush({ granted: false, canAskAgain: true }, now - 1000, now)).toBe(false);
    expect(shouldExplainPush({ granted: false, canAskAgain: true }, now - PUSH_ASK_AGAIN_MS, now)).toBe(true);
    expect(shouldExplainPush({ granted: false, canAskAgain: true }, Number.NaN, now)).toBe(true);
  });

  it('gives somebody who works only for HR a reason of their own, without stock', () => {
    expect(pushReason(false)).toMatch(/approval.*stock/);
    expect(pushReason(true)).toMatch(/HR/);
    expect(pushReason(true)).not.toMatch(/stock/);
  });

  it('shows only the switches that decide a push', () => {
    expect(PREFERENCE_GROUPS.flatMap((g) => g.items.map((i) => i.key)).sort()).toEqual(['assistantNotices', 'deviceAlert', 'grCreated', 'lowStockAlert', 'poApprovalRequired']);
  });

  it('shows the switch of Ask AI where the server knows it, and not to somebody who works only for HR', () => {
    const titles = (raw: Record<string, unknown>, hrAlone = false) => preferenceGroups(toPreferences(raw), hrAlone).map(({ title }) => title);
    expect(titles({ assistantNotices: false })).toEqual(['Ask AI', 'Stock and buying', 'Security']);
    expect(titles({})).toEqual(['Stock and buying', 'Security']);
    expect(titles({ assistantNotices: true }, true)).toEqual(['Security']);
    expect([toPreferences({ assistantNotices: false }).assistantNotices, 'assistantNotices' in toPreferences({})]).toEqual([false, false]);
  });

  it('labels priority in plain words', () => {
    expect(priorityTone('CRITICAL')).toBe('danger');
    expect(priorityLabel('CRITICAL')).toBe('Urgent');
    expect(priorityLabel('HIGH')).toBe('Important');
    expect(priorityLabel('NORMAL')).toBeNull();
  });

  it('caps the badge at 99+', () => {
    expect(countLabel(0)).toBe('');
    expect(countLabel(7)).toBe('7');
    expect(countLabel(140)).toBe('99+');
  });

  it('keeps only the server’s switches, on unless turned off', () => {
    const prefs = toPreferences({ pushEnabled: false, lowStockAlert: false, emailEnabled: true, id: 'x' });
    expect(prefs.pushEnabled).toBe(false);
    expect(prefs.lowStockAlert).toBe(false);
    expect(prefs.grCreated).toBe(true);
    expect(Object.keys(prefs)).not.toContain('emailEnabled');
  });
});

import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request = require('supertest');
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { Automation, TriggerType } from '../src/modules/crm/automations/automation.schema';
import { AutomationTriggers } from '../src/modules/crm/automations/automation-triggers.service';
import { DealQuotationsService } from '../src/modules/crm/deals/deal-quotations.service';
import { STARTER_SETUP, type CrmSetup } from '../src/modules/crm/setup/crm-setup.schema';
import { QUOTATION_STATUS_EVENT } from '../src/modules/sales-quotations/deal-news';
import { crmCompany, type CrmCompany, type Json, type Person } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';
import { grLineItem, todayDateString, unwrap } from './helpers/e2e-http';
import { setModule } from './helpers/module-config';
import { settleRelay } from './helpers/relay';

const on = { ...STARTER_SETUP.features, deals: true };

/** CRM step 4B (#1094): a deal is quoted, followed until it is an order, and may ask for things before a stage. */
describe('CRM deals and quotations (e2e)', () => {
  let app: INestApplication;
  let crm: CrmCompany;
  let priya: Person;
  jest.setTimeout(300_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    crm = await crmCompany(app);
    await crm.publish({ features: on });
    await setModule(app, crm.owner, 'approvals', true);
    priya = await crm.person('Priya');
    // There is something to sell: an order reserves it. It comes in as goods do, on a goods receipt.
    const receipt = await crm.call(crm.owner.token, 'post', '/goods-receipts', 201, {
      grDate: todayDateString(),
      shopId: crm.shopA,
      supplierName: 'Stock Supplier',
      items: [grLineItem({ productId: crm.owner.productId, storageLocationId: crm.owner.storageLocationId, quantity: 100, purchaseRate: 60 })],
    });
    await crm.call(crm.owner.token, 'post', `/goods-receipts/${receipt.id}/post`, 201);
  });
  afterAll(async () => { if (app) await app.close(); });

  const read = (id: string, as = priya.token) => crm.call(as, 'get', `/crm/deals/${id}`, 200);
  const move = (as: string, id: string, stageKey: string, status = 200, more: Json = {}) => crm.call(as, 'post', `/crm/deals/${id}/stage`, status, { stageKey, ...more });
  const quote = (id: string, status = 201, as = priya.token) => crm.call(as, 'post', `/crm/deals/${id}/quotations`, status, {});
  const send = (id: string) => crm.call(crm.owner.token, 'post', `/sales-quotations/${id}/send`, 201);
  const portal = async (quotationId: string, action: 'accept' | 'decline' | 'request-revision' | '', body?: Json) => {
    const { portalToken } = await crm.prisma.salesQuotationHeader.findUniqueOrThrow({ where: { id: quotationId } });
    const path = `/api/v1/quotation-portal/quotes/${portalToken}${action ? `/${action}` : ''}`;
    const res = await (action ? request(app.getHttpServer()).post(path).send(body ?? {}) : request(app.getHttpServer()).get(path));
    return { status: res.status, body: res.status < 300 ? unwrap<Json>(res.body) : res.body };
  };

  /** A deal of two of the product at 100, made from a lead with an email, and the lead made a customer. */
  async function quotable(value?: number): Promise<{ leadId: string; dealId: string }> {
    // A shop has no two customers of one name.
    const tag = Math.random().toString(36).slice(2, 10);
    const lead = await crm.lead(priya.token, { name: `Buyer ${tag}`, email: `buyer-${tag}@example.com` });
    const made = await crm.call(priya.token, 'post', `/crm/leads/${lead.id}/deals`, 201, { items: [{ productId: crm.owner.productId, quantity: 2, price: 100 }], ...(value ? { value } : {}) });
    await crm.call(priya.token, 'post', `/crm/leads/${lead.id}/convert`, 200, {});
    return { leadId: lead.id, dealId: made.id };
  }

  /** Lets the news reach the deal: the relay queues it, and a worker writes it. */
  async function until(dealId: string, done: (deal: Json) => boolean): Promise<Json> {
    for (let turn = 0; turn < 150; turn += 1) {
      await settleRelay(app, crm.owner.companyId);
      const deal = await read(dealId, crm.owner.token);
      if (done(deal)) return deal;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    throw new Error(`The deal never got there: ${JSON.stringify(await read(dealId, crm.owner.token))}`);
  }
  const states = (deal: Json) => deal.events.filter((one: Json) => one.type === 'QUOTATION').map((one: Json) => one.data.state);

  it('goes from a lead to a paid order without typing anything twice', async () => {
    if (!E2E_DB_ENABLED) return;
    const salesPerson = await crm.prisma.salesPerson.create({ data: { companyId: crm.owner.companyId, name: 'Priya S', userId: priya.id } });
    const early = await crm.lead(priya.token);
    const notYet = await crm.call(priya.token, 'post', `/crm/leads/${early.id}/deals`, 201, { items: [{ productId: crm.owner.productId, quantity: 1, price: 10 }] });
    expect((await quote(notYet.id, 400)).code).toBe('NOT_A_CUSTOMER');

    const { leadId, dealId } = await quotable(150);
    expect((await read(dealId)).items[0]).toMatchObject({ stock: expect.any(String) });
    const made = await quote(dealId);
    expect(made).toMatchObject({ total: '200' });
    let deal = await read(dealId);
    // The deal is worth what was quoted.
    expect(deal).toMatchObject({ value: '200', quotations: [{ id: made.id, number: made.number, status: 'DRAFT', total: '200', order: null }] });
    expect(await crm.call(priya.token, 'get', `/crm/leads/${leadId}/quotations`, 200)).toMatchObject([{ id: made.id }]);

    await send(made.id);
    await until(dealId, (one) => states(one).includes('SENT'));
    expect((await portal(made.id, '')).body).toMatchObject({ canDecline: true });
    expect((await portal(made.id, 'accept')).status).toBe(201);
    await until(dealId, (one) => states(one).includes('ACCEPTED'));

    const { salesOrderId } = await crm.call(crm.owner.token, 'post', `/sales-quotations/${made.id}/convert-to-sales-order`, 201);
    deal = await until(dealId, (one) => one.stageKind === 'WON');
    const order = await crm.prisma.salesOrderHeader.findUniqueOrThrow({ where: { id: salesOrderId } });
    expect(order.salesPersonId).toBe(salesPerson.id);
    expect(deal.quotations[0].order).toMatchObject({ id: salesOrderId, number: order.soNumber });
    expect(deal.events.filter((one: Json) => one.type === 'STAGE').at(-1)).toMatchObject({ stageName: 'Won', fromStageKey: 'new', data: { automatic: true, order: order.soNumber } });

    // Taken back by a person, and the same news arriving again leaves it where the person put it.
    await move(priya.token, dealId, 'quoted');
    const news = await crm.prisma.outboxEvent.findMany({ where: { companyId: crm.owner.companyId, eventType: QUOTATION_STATUS_EVENT, aggregateId: made.id } });
    const converted = news.find((one) => (one.payload as Json).status === 'CONVERTED')!;
    const again = (eventId: string) => TenantContext.run({ companyId: crm.owner.companyId, inRLSTx: false, systemAccess: false }, () =>
      app.get(DealQuotationsService, { strict: false }).apply({ ...(converted.payload as Json), companyId: crm.owner.companyId, eventId } as never));
    await again(converted.eventId);
    expect((await read(dealId)).stageKey).toBe('quoted');
    // News it has not had would move it, so the line above did reach the deal.
    await again(randomUUID());
    expect((await read(dealId)).stageKind).toBe('WON');

    await crm.call(crm.owner.token, 'post', `/sales-orders/${salesOrderId}/confirm`, 201);
    const invoice = await crm.call(crm.owner.token, 'post', '/invoices', 201, { shopId: crm.shopA, customerId: order.customerId, salesOrderId });
    await crm.call(crm.owner.token, 'post', '/payments', 201, { invoiceId: invoice.id, amount: Number(invoice.totalValue), method: 'Cash' });
    expect((await crm.prisma.invoiceHeader.findUniqueOrThrow({ where: { id: invoice.id } })).status).toBe('PAID');
  });

  it('tells the deal that a draft was deleted', async () => {
    if (!E2E_DB_ENABLED) return;
    const { dealId } = await quotable();
    const made = await quote(dealId);
    await crm.call(crm.owner.token, 'delete', `/sales-quotations/${made.id}`, 200);
    // The news outlives the quotation it is about.
    const deal = await until(dealId, (one) => states(one).includes('CANCELLED'));
    expect(deal.quotations).toEqual([]);
  });

  it('writes each send, a request for changes, a refusal and an expiry', async () => {
    if (!E2E_DB_ENABLED) return;
    const { dealId } = await quotable();
    const first = await quote(dealId);
    await send(first.id);
    // Each piece of news is waited for, so that the order they are written in is the order they happened.
    await until(dealId, (one) => states(one).includes('SENT'));
    expect((await portal(first.id, 'request-revision', { requestedTotal: 150 })).status).toBe(201);
    await until(dealId, (one) => states(one).includes('USER_REQUESTED'));
    await crm.call(crm.owner.token, 'post', `/sales-quotations/${first.id}/resend`, 201);
    let deal = await until(dealId, (one) => states(one).filter((state: string) => state === 'SENT').length === 2);
    expect(states(deal)).toEqual(['MADE', 'SENT', 'USER_REQUESTED', 'SENT']);

    expect((await portal(first.id, 'decline')).body.quotation).toMatchObject({ status: 'CANCELLED', declined: true });
    deal = await until(dealId, (one) => states(one).includes('REFUSED'));
    expect(deal.quotations[0]).toMatchObject({ status: 'CANCELLED', refused: true });

    const second = await quote(dealId);
    await send(second.id);
    await crm.prisma.salesQuotationHeader.update({ where: { id: second.id }, data: { validUntil: new Date(Date.now() - 3 * 86_400_000) } });
    const quotations = app.get(DealQuotationsService, { strict: false });
    await quotations.expire();
    await quotations.expire();
    deal = await until(dealId, (one) => states(one).includes('EXPIRED'));
    expect(states(deal).filter((state: string) => state === 'EXPIRED')).toHaveLength(1);
    expect(deal.quotations[0]).toMatchObject({ id: second.id, expired: true });
  });

  /** A quotation made on the lead page of a lead that is a customer and has no deal. */
  async function lone(): Promise<{ leadId: string; make: () => Promise<Json> }> {
    const tag = Math.random().toString(36).slice(2, 10);
    const lead = await crm.lead(priya.token, { name: `Lone ${tag}`, email: `lone-${tag}@example.com` });
    await crm.call(priya.token, 'post', `/crm/leads/${lead.id}/convert`, 200, {});
    const items = [{ productId: crm.owner.productId, quantity: 1, unitPrice: 100 }];
    return { leadId: lead.id, make: () => crm.call(priya.token, 'post', `/crm/leads/${lead.id}/quotations`, 201, { items }) };
  }
  const told = async (leadId: string) => (await crm.prisma.crmLeadEvent.findMany({ where: { leadId, type: 'QUOTATION' }, orderBy: { createdAt: 'asc' } })).flatMap((one) => (one.data as { state?: string }).state ?? []);
  /** Waits for what the relay and the worker write. */
  async function eventually(done: () => Promise<boolean>): Promise<void> {
    for (let turn = 0; turn < 150; turn += 1) {
      await settleRelay(app, crm.owner.companyId);
      if (await done()) return;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    throw new Error('It never happened');
  }

  it('tells the lead what happens to a quotation made without a deal, and nothing of one made outside the CRM', async () => {
    if (!E2E_DB_ENABLED) return;
    const { leadId, make } = await lone();
    const plain = await make();
    await send(plain.id);
    await eventually(async () => (await told(leadId)).includes('SENT'));
    // Only a deal can be refused: there is nowhere to keep the refusal otherwise.
    expect((await portal(plain.id, '')).body).toMatchObject({ canDecline: false });
    expect((await portal(plain.id, 'decline')).status).toBe(400);
    expect((await portal(plain.id, 'accept')).status).toBe(201);
    await eventually(async () => (await told(leadId)).includes('ACCEPTED'));
    expect(await told(leadId)).toEqual(['SENT', 'ACCEPTED']);
    // The lead's page still lists it once.
    expect((await crm.call(priya.token, 'get', `/crm/leads/${leadId}/quotations`, 200)).map((one: Json) => one.id)).toEqual([plain.id]);

    const { customerId } = await crm.prisma.salesQuotationHeader.findUniqueOrThrow({ where: { id: plain.id } });
    const outside = await crm.call(crm.owner.token, 'post', '/sales-quotations', 201, { customerId, shopId: crm.shopA, items: [{ productId: crm.owner.productId, quantity: 1, unitPrice: 100 }] });
    await send(outside.id);
    expect(await crm.prisma.outboxEvent.count({ where: { eventType: QUOTATION_STATUS_EVENT, aggregateId: outside.id } })).toBe(0);
  });

  it('starts automations for a quotation with or without a deal, and once', async () => {
    if (!E2E_DB_ENABLED) return;
    const heard: TriggerType[] = ['quotation_sent', 'quotation_accepted', 'quotation_expired', 'order_created'];
    const automations = heard.map((type): Automation => ({ key: type, name: type, active: true, trigger: { type, to: '' }, when: [], steps: [{ kind: 'do', action: 'label', label: type }], activeSince: null }));
    await crm.publish({ features: { ...on, automations: true }, automations });
    try {
      const { leadId, make } = await lone();
      const first = await make();
      await send(first.id);
      expect((await portal(first.id, 'accept')).status).toBe(201);
      await crm.call(crm.owner.token, 'post', `/sales-quotations/${first.id}/convert-to-sales-order`, 201);
      const second = await make();
      await send(second.id);
      await crm.prisma.salesQuotationHeader.update({ where: { id: second.id }, data: { validUntil: new Date(Date.now() - 3 * 86_400_000) } });
      const quotations = app.get(DealQuotationsService, { strict: false });
      await quotations.expire();
      await quotations.expire();
      const labels = async (id: string) => (await crm.prisma.crmLead.findUniqueOrThrow({ where: { id } })).labels;
      const sweep = () => app.get(AutomationTriggers, { strict: false }).company(crm.owner.companyId, new Date(Date.now() + 1_000));
      // Two quotations were sent, so five runs: the news of the second sending may come after every label is there.
      const started = () => crm.prisma.crmAutomationRun.findMany({ where: { leadId }, select: { automationKey: true } });
      await eventually(async () => { await sweep(); return (await started()).length > heard.length && (await labels(leadId)).length === heard.length; });
      expect([...(await labels(leadId))].sort()).toEqual([...heard].sort());
      expect((await told(leadId)).filter((state) => state === 'EXPIRED')).toHaveLength(1);
      // Each other thing happened once.
      expect((await started()).map((run) => run.automationKey).sort()).toEqual(['order_created', 'quotation_accepted', 'quotation_expired', 'quotation_sent', 'quotation_sent']);

      // With a deal the news goes to the deal, and starts the automation from there only.
      const withDeal = await quotable();
      const made = await quote(withDeal.dealId);
      await send(made.id);
      await eventually(async () => { await sweep(); return (await labels(withDeal.leadId)).includes('quotation_sent'); });
      await sweep();
      expect(await crm.prisma.crmAutomationRun.count({ where: { leadId: withDeal.leadId, automationKey: 'quotation_sent' } })).toBe(1);
      expect(await told(withDeal.leadId)).toEqual([]);
    } finally {
      await crm.publish({ features: on, automations: [] });
    }
  });

  it('lets whoever works the deal quote and send, without seeing the lead', async () => {
    if (!E2E_DB_ENABLED) return;
    const arun = await crm.person('Arun');
    const { leadId, dealId } = await quotable();
    await crm.call(crm.owner.token, 'post', `/crm/deals/${dealId}/owner`, 200, { ownerId: arun.id });
    await crm.call(arun.token, 'get', `/crm/leads/${leadId}`, 404);
    const made = await quote(dealId, 201, arun.token);
    expect(await crm.call(arun.token, 'post', `/crm/deals/${dealId}/quotations/${made.id}/send`, 200)).toMatchObject({ status: 'SENT' });
    // Only the deal's own.
    const other = await quote((await quotable()).dealId);
    await crm.call(arun.token, 'post', `/crm/deals/${dealId}/quotations/${other.id}/send`, 404);
  });

  it('links a quotation made on the lead page to the lead’s only open deal', async () => {
    if (!E2E_DB_ENABLED) return;
    const { leadId, dealId } = await quotable();
    const made = await crm.call(priya.token, 'post', `/crm/leads/${leadId}/quotations`, 201, { items: [{ productId: crm.owner.productId, quantity: 3, unitPrice: 100 }] });
    expect(await read(dealId)).toMatchObject({ value: '300', quotations: [{ id: made.id }] });
  });

  it('asks for what a stage needs, and for approval', async () => {
    if (!E2E_DB_ENABLED) return;
    const stages = STARTER_SETUP.pipelines[0]!.stages;
    const asking = (needs: Record<string, Partial<CrmSetup['pipelines'][number]['stages'][number]['needs']>>) => ({
      features: on,
      pipelines: [{ ...STARTER_SETUP.pipelines[0]!, stages: stages.map((one) => ({ ...one, needs: { ...one.needs, ...needs[one.key] } })) }],
    });
    await expect(crm.publish({ ...asking({ lost: { value: true } }) })).rejects.toThrow(/Nothing can be asked/);
    await expect(crm.publish({ ...asking({ new: { quotation: true } }) })).rejects.toThrow(/starts/);
    await expect(crm.publish({ ...asking({ won: { approval: true } }) })).rejects.toThrow(/Name who approves/);
    await crm.publish({ ...asking({ negotiation: { quotation: true, expectedOn: true }, won: { approval: true } }), dealApproverId: crm.owner.user.id });
    try {
      const { dealId } = await quotable();
      expect(await move(priya.token, dealId, 'negotiation', 409)).toMatchObject({ code: 'STAGE_NEEDS' });
      await quote(dealId);
      await crm.call(priya.token, 'patch', `/crm/deals/${dealId}`, 200, { expectedOn: '2027-02-01' });
      expect((await move(priya.token, dealId, 'negotiation')).stageKey).toBe('negotiation');

      // A salesperson asks; the deal waits where it is.
      let deal = await move(priya.token, dealId, 'won');
      expect(deal).toMatchObject({ stageKey: 'negotiation', approval: { stageKey: 'won', mine: false } });
      expect((await move(priya.token, dealId, 'won', 409)).code).toBe('WAITING_APPROVAL');
      const waiting = () => crm.prisma.approvalRequest.findFirstOrThrow({ where: { referenceId: dealId, status: 'PENDING' } });
      await crm.call(crm.owner.token, 'post', `/approvals/${(await waiting()).id}/reject`, 200, { rejectionReason: 'Ask for an advance first' });
      deal = await read(dealId);
      expect(deal).toMatchObject({ stageKey: 'negotiation', approval: null });
      expect(deal.events.at(-1)).toMatchObject({ type: 'APPROVAL', data: { state: 'refused', reason: 'Ask for an advance first' } });

      await move(priya.token, dealId, 'won');
      const asked = await waiting();
      await crm.call(crm.owner.token, 'post', `/approvals/${asked.id}/approve`, 200, {});
      expect(await read(dealId)).toMatchObject({ stageKind: 'WON', approval: null });
      expect(await crm.prisma.approvalRequest.findUniqueOrThrow({ where: { id: asked.id } })).toMatchObject({ status: 'APPROVED' });

      // Moved elsewhere while waiting: the request is closed.
      await move(priya.token, dealId, 'negotiation');
      await move(priya.token, dealId, 'won');
      const open = await waiting();
      await move(priya.token, dealId, 'quoted');
      expect(await crm.prisma.approvalRequest.findUniqueOrThrow({ where: { id: open.id } })).toMatchObject({ status: 'REJECTED' });

      // The approver moving it is the approval.
      expect((await move(crm.owner.token, dealId, 'won')).stageKind).toBe('WON');
    } finally {
      await crm.publish({ features: on });
    }
  });

  it('takes an approval by rule back when a quotation makes the deal larger, and never stops an order', async () => {
    if (!E2E_DB_ENABLED) return;
    await crm.publish({ features: on, dealRules: [{ by: 'amount', from: 150, stages: [], approverIds: [crm.owner.user.id] }] });
    try {
      // Two at 100, agreed at 160.
      const { dealId } = await quotable(160);
      expect((await move(priya.token, dealId, 'won')).approval).toMatchObject({ stageKey: 'won' });
      const made = await quote(dealId);
      const changed = await read(dealId);
      expect(changed).toMatchObject({ stageKind: 'OPEN', approval: null });
      expect(Number(changed.value)).toBeGreaterThan(160);
      expect(changed.events.find((one: Json) => one.type === 'APPROVAL' && one.data.state === 'dropped')).toBeDefined();
      expect(await crm.prisma.approvalRequest.count({ where: { referenceId: dealId, status: 'PENDING' } })).toBe(0);
      await send(made.id);
      await until(dealId, (one) => states(one).includes('SENT'));
      expect((await portal(made.id, 'accept')).status).toBe(201);
      await until(dealId, (one) => states(one).includes('ACCEPTED'));
      await crm.call(crm.owner.token, 'post', `/sales-quotations/${made.id}/convert-to-sales-order`, 201);
      const deal = await until(dealId, (one) => one.stageKind === 'WON');
      expect(deal.events.filter((one: Json) => one.type === 'STAGE').at(-1)).toMatchObject({ data: { automatic: true, missing: 'an approval' } });
    } finally {
      await crm.publish({ features: on, dealRules: [] });
    }
  });

  it('wins a deal for an order that exists, and writes down what the stage asked for and did not get', async () => {
    if (!E2E_DB_ENABLED) return;
    const stages = STARTER_SETUP.pipelines[0]!.stages;
    await crm.publish({ features: on, dealApproverId: crm.owner.user.id, pipelines: [{ ...STARTER_SETUP.pipelines[0]!, stages: stages.map((one) => (one.key === 'won' ? { ...one, needs: { ...one.needs, expectedOn: true, approval: true } } : one)) }] });
    try {
      const { dealId } = await quotable();
      const made = await quote(dealId);
      await send(made.id);
      await until(dealId, (one) => states(one).includes('SENT'));
      expect((await portal(made.id, 'accept')).status).toBe(201);
      await until(dealId, (one) => states(one).includes('ACCEPTED'));
      await crm.call(crm.owner.token, 'post', `/sales-quotations/${made.id}/convert-to-sales-order`, 201);
      const deal = await until(dealId, (one) => one.stageKind === 'WON');
      expect(deal.events.filter((one: Json) => one.type === 'STAGE').at(-1)).toMatchObject({ data: { automatic: true, missing: 'the date you expect it by and an approval' } });
    } finally {
      await crm.publish({ features: on });
    }
  });
});

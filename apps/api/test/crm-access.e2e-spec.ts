import type { INestApplication } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
import { AutomationsController } from '../src/modules/crm/automations/automations.controller';
import { CampaignsController } from '../src/modules/crm/campaigns/campaigns.controller';
import { BatchController } from '../src/modules/crm/batch/batch.controller';
import { CareController } from '../src/modules/crm/care/care.controller';
import { CrmController } from '../src/modules/crm/crm.controller';
import { SavedReportsController } from '../src/modules/crm/report-builder/saved-reports.controller';
import { InsightsController } from '../src/modules/crm/insights/insights.controller';
import { ErasureController } from '../src/modules/crm/erasure/erasure.controller';
import { EmailController } from '../src/modules/crm/email/email.controller';
import { ListExportsController } from '../src/modules/crm/reports/list-exports.controller';
import { BookingController } from '../src/modules/crm/booking/booking.controller';
import { LoyaltyController } from '../src/modules/crm/loyalty/loyalty.controller';
import { VisitsController } from '../src/modules/crm/visits/visits.controller';
import { MeetingsController } from '../src/modules/crm/meetings/meetings.controller';
import { MyDashboardController } from '../src/modules/crm/dashboards/my-dashboard.controller';
import { TargetsController } from '../src/modules/crm/targets/targets.controller';
import { TasksController } from '../src/modules/crm/tasks/tasks.controller';
import { MergeController } from '../src/modules/crm/merge/merge.controller';
import { MarketplacesController } from '../src/modules/crm/marketplaces/marketplaces.controller';
import { PeopleController } from '../src/modules/crm/people/people.controller';
import { ArticlesController } from '../src/modules/crm/articles/articles.controller';
import { SiteChatsController } from '../src/modules/crm/site-chat/site-chats.controller';
import { STARTER_SETUP } from '../src/modules/crm/setup/crm-setup.schema';
import { DealCommentsController, LeadCommentsController, TicketCommentsController } from '../src/modules/record-comments/record-comments.controller';
import { crmCompany, type CrmCompany, type Json, type Person } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';

/**
 * Nobody reaches a colleague's lead, another shop's lead or another company's lead, by any route (#1091).
 * Every route of the CRM must stand in ONE of the two tables below; the first test fails for a route that is missing.
 */
type Try = { path: (lead: Json) => string; body?: Json };

/** Routes about one lead: 404 for a lead that is not the person's, the same as for one that does not exist. */
const ONE_LEAD: Record<string, Try> = {
  'GET leads/:id': { path: (l) => `/crm/leads/${l.id}` },
  'PATCH leads/:id': { path: (l) => `/crm/leads/${l.id}`, body: { need: 'changed' } },
  'POST leads/:id/owner': { path: (l) => `/crm/leads/${l.id}/owner`, body: { ownerId: null } },
  'POST leads/:id/status': { path: (l) => `/crm/leads/${l.id}/status`, body: { statusKey: 'nurturing' } },
  'POST leads/:id/labels': { path: (l) => `/crm/leads/${l.id}/labels`, body: { label: 'x' } },
  'POST leads/:id/undo': { path: (l) => `/crm/leads/${l.id}/undo` },
  'POST leads/:id/history/:eventId/undo': { path: (l) => `/crm/leads/${l.id}/history/00000000-0000-4000-8000-000000000001/undo` },
  'POST leads/:id/permissions': { path: (l) => `/crm/leads/${l.id}/permissions`, body: { given: false, agreed: [{ channel: 'WHATSAPP', purpose: 'PROMOTION' }] } },
  'POST leads/:id/calls': { path: (l) => `/crm/leads/${l.id}/calls`, body: { outcome: 'INTERESTED' } },
  'POST leads/:id/verify': { path: (l) => `/crm/leads/${l.id}/verify`, body: { result: 'INTERESTED' } },
  'POST leads/:id/notes': { path: (l) => `/crm/leads/${l.id}/notes`, body: { note: 'x' } },
  'POST leads/:id/follow-ups': { path: (l) => `/crm/leads/${l.id}/follow-ups`, body: { dueAt: '2027-01-05T10:00:00Z' } },
  'PATCH follow-ups/:id': { path: (l) => `/crm/follow-ups/${l.followUpId}`, body: { done: true } },
  'GET leads/:id/customers': { path: (l) => `/crm/leads/${l.id}/customers` },
  'POST leads/:id/convert': { path: (l) => `/crm/leads/${l.id}/convert`, body: {} },
  'GET leads/:id/quotations': { path: (l) => `/crm/leads/${l.id}/quotations` },
  'POST leads/:id/quotations': { path: (l) => `/crm/leads/${l.id}/quotations`, body: { items: [{ productId: '00000000-0000-4000-8000-000000000001', quantity: 1, unitPrice: 1 }] } },
  'POST leads/:id/quotations/:quotationId/send': { path: (l) => `/crm/leads/${l.id}/quotations/00000000-0000-4000-8000-000000000001/send` },
};
const COMMENT = '00000000-0000-4000-8000-000000000001';
/** The comments and files of a lead: another controller, the same rule. */
const COMMENTS: Record<string, Try> = {
  'GET /': { path: (l) => `/crm/leads/${l.id}/comments` },
  'GET people': { path: (l) => `/crm/leads/${l.id}/comments/people` },
  'POST /': { path: (l) => `/crm/leads/${l.id}/comments`, body: { body: 'x', key: COMMENT } },
  'POST :commentId/files/:fileId': { path: (l) => `/crm/leads/${l.id}/comments/${COMMENT}/files/${COMMENT}` },
  'GET :commentId/files/:fileId': { path: (l) => `/crm/leads/${l.id}/comments/${COMMENT}/files/${COMMENT}` },
  'DELETE :commentId': { path: (l) => `/crm/leads/${l.id}/comments/${COMMENT}` },
  'DELETE :commentId/files/:fileId': { path: (l) => `/crm/leads/${l.id}/comments/${COMMENT}/files/${COMMENT}` },
};
/** Routes that answer with many leads or figures: nothing of a hidden lead may be in the answer. */
const LISTS: Record<string, string> = {
  'GET leads': '/crm/leads?closed=true&limit=100&q=Secret',
  'GET leads/board': '/crm/leads/board?q=Secret',
  'GET leads/check': '/crm/leads/check?phone=9811122233',
  'GET my-day': '/crm/my-day',
  'GET people': '/crm/people?q=Secret',
  'GET organisations': '/crm/organisations?q=Secret',
};
/** Tested below or in the other specs, with the reason why they are in neither table. */
const ELSEWHERE: Record<string, string> = {
  'GET leads/summary': 'counts, below',
  'GET dashboard': 'counts, below',
  'GET leads/export': 'needs crm_lead:export, below',
  'POST people/merge': 'needs crm_lead:manage, below',
  'POST leads/:id/shop': 'needs crm_lead:company, below',
  'GET shops/:id/people': 'below',
  'POST leads': 'crm-leads: a shop the person does not work in',
  'GET setup': 'holds no lead',
  'PATCH setup': 'crm-setup',
  'GET setup/versions': 'crm-pipelines',
  'POST setup/go-back': 'crm-pipelines',
  'POST setup/merge-stage': 'crm-pipelines',
  'GET imports': 'crm-import',
  'POST imports/read': 'crm-import: reads the file only',
  'POST imports/check': 'crm-import',
  'POST imports': 'crm-import',
  'POST imports/:id/take-back': 'crm-import',
  'GET imports/:id/old-values': 'crm-import-more',
};

/** The automations (#1095) have their own controller: whoever may see a run's lead sees the run. Tested in crm-automations. */
const AUTOMATION_ROUTES = ['GET automation-runs', 'GET automations/choices', 'GET leads/:id/automation-runs', 'POST automation-runs/:id/retry', 'POST automation-runs/:id/stop', 'POST automations/test', 'POST leads/:id/series'];

/** Saved reports (#1097) are read with the reader's own rights. Tested in crm-saved-reports. */
const SAVED_REPORT_ROUTES = ['DELETE :id', 'GET /', 'GET :id/export', 'GET :id/run', 'GET fields', 'GET recipients', 'PATCH :id', 'POST /', 'POST preview'];

/** Groups of customers and campaigns (#1098): only for whoever manages the shop. Tested in crm-campaigns. */
const CAMPAIGN_ROUTES = [
  'DELETE campaigns/:id', 'DELETE segments/:id', 'GET campaigns', 'GET campaigns/:id/preview', 'GET campaigns/:id/result', 'GET segments', 'GET segments/choices', 'PATCH campaigns/:id', 'PATCH segments/:id',
  'POST campaigns', 'POST campaigns/:id/approve', 'POST campaigns/:id/restart', 'POST campaigns/:id/stop', 'POST segments', 'POST segments/count',
];

/** After the sale (#1098): of the shops a person works in; the rules only for whoever manages one. Tested in crm-care. */
const CARE_ROUTES = [
  'DELETE care/rules/:id', 'GET care/customers', 'GET care/feedback', 'GET care/items', 'GET care/people', 'GET care/rules', 'GET complaints', 'GET leads/:id/referral', 'GET referrals',
  'PATCH complaints/:id', 'POST care/items/:id/done', 'POST care/rules', 'POST complaints', 'PUT care/rules/:id', 'PUT leads/:id/referral',
];

/** One action on many records, and the Bin (#1171): each record by the rule of one. Tested in crm-bin. */
const BATCH_ROUTES = ['DELETE deals/:id', 'DELETE leads/:id', 'GET bin', 'POST deals/:id/restore', 'POST deals/batch', 'POST leads/:id/restore', 'POST leads/batch'];

/** People and companies (#1171): seen through their leads and deals, or by whoever added them. Tested in crm-people. */
const PEOPLE_ROUTES = ['GET duplicates', 'GET organisations/:id', 'GET people/:id', 'PATCH organisations/:id', 'PATCH people/:id', 'POST duplicates/not-same', 'POST organisations', 'POST organisations/merge', 'POST people'];

/** Tasks (#1171): one's own, those one gave, and all of a shop for who sees its leads. Tested in crm-tasks. */
const TASK_ROUTES = ['DELETE tasks/:id', 'GET shops/:id/staff', 'GET tasks', 'PATCH tasks/:id', 'POST tasks'];

/** Meetings and the person's own calendar address (#1176): seen by who comes, who planned them and who sees the record. Tested in crm-meetings. */
const MEETING_ROUTES = ['DELETE calendar-feed', 'GET calendar-feed', 'GET meetings', 'GET meetings/people', 'PATCH meetings/:id', 'POST calendar-feed', 'POST meetings', 'POST meetings/:id/finish'];

/** Booking pages (#1176): one's own, and as a manager those of the shop. Tested in crm-booking. */
const BOOKING_ROUTES = ['DELETE booking-pages/:id', 'GET booking-pages', 'POST booking-pages', 'PUT booking-pages/:id'];

/** Visits at customers (#1176): one's own, of one's team and those one planned. Tested in crm-visits. */
const VISIT_ROUTES = ['DELETE visits/:id', 'GET visits', 'PATCH visits/:id', 'POST visits', 'POST visits/:id/check-in', 'POST visits/:id/check-out', 'POST visits/order'];

/** Mail that staff start, and its templates (#1171). Tested in crm-email-start. */
const EMAIL_ROUTES = ['DELETE email-templates/:id', 'GET email-templates', 'GET email-templates/:id/filled', 'PATCH email-templates/:id', 'POST email-templates', 'POST emails'];

/** The shop's accounts at marketplaces (#1174): only for who may change the setup, in the shops they work in. Tested in crm-marketplaces. */
const MARKETPLACE_ROUTES = ['DELETE :id', 'DELETE :id/keys', 'GET /', 'POST /', 'POST :id/address', 'PUT :id', 'PUT :id/keys'];

/** With the features on whose routes are in the table: a switched-off one answers 403 before anything is looked up. */
const WITH_SCORING = { ...STARTER_SETUP.features, aiScore: true };

describe('who reaches which lead (e2e)', () => {
  let app: INestApplication;
  let crm: CrmCompany;
  let priya: Person;
  let arun: Person;
  let meera: Person;
  let hidden: Json;
  jest.setTimeout(240_000);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    app = await createE2eApp();
    crm = await crmCompany(app);
    await crm.publish({ features: WITH_SCORING });
    [priya, arun, meera] = [await crm.person('Priya'), await crm.person('Arun'), await crm.person('Meera', crm.shopB)];
    hidden = await crm.lead(priya.token, { name: 'Secret Person', organisation: 'Secret Traders', phone: '98111 22233', need: 'Secret order', followUpAt: '2027-01-04T10:00:00Z' });
    hidden.followUpId = hidden.timeline.find((one: Json) => one.type === 'FOLLOW_UP').id;
  });
  afterAll(async () => { if (app) await app.close(); });

  const routesOf = (controller: { prototype: unknown }) => {
    const verbs = { [RequestMethod.GET]: 'GET', [RequestMethod.POST]: 'POST', [RequestMethod.PATCH]: 'PATCH', [RequestMethod.PUT]: 'PUT', [RequestMethod.DELETE]: 'DELETE' } as Record<number, string>;
    const proto = controller.prototype as Record<string, object>;
    return Object.getOwnPropertyNames(proto).filter((name) => name !== 'constructor' && Reflect.hasMetadata(PATH_METADATA, proto[name])).map((name) => `${verbs[Reflect.getMetadata(METHOD_METADATA, proto[name])]} ${Reflect.getMetadata(PATH_METADATA, proto[name])}`);
  };
  it('knows every route of the CRM', () => {
    expect(routesOf(CrmController).sort()).toEqual([...Object.keys(ONE_LEAD), ...Object.keys(LISTS), ...Object.keys(ELSEWHERE)].sort());
    expect(routesOf(LeadCommentsController).sort()).toEqual(Object.keys(COMMENTS).sort());
    expect(routesOf(AutomationsController).sort()).toEqual(AUTOMATION_ROUTES);
    expect(routesOf(SavedReportsController).sort()).toEqual(SAVED_REPORT_ROUTES);
    expect(routesOf(CampaignsController).sort()).toEqual(CAMPAIGN_ROUTES);
    expect(routesOf(CareController).sort()).toEqual(CARE_ROUTES);
    expect(routesOf(BatchController).sort()).toEqual(BATCH_ROUTES);
    expect(routesOf(TasksController).sort()).toEqual(TASK_ROUTES);
    expect(routesOf(MeetingsController).sort()).toEqual(MEETING_ROUTES);
    expect(routesOf(BookingController).sort()).toEqual(BOOKING_ROUTES);
    expect(routesOf(VisitsController).sort()).toEqual(VISIT_ROUTES);
    // Of the customers of the shops a person works in. Tested in crm-loyalty.
    expect(routesOf(LoyaltyController).sort()).toEqual(['GET customers/:id', 'POST customers/:id/correct', 'POST customers/:id/used']);
    expect(routesOf(EmailController).sort()).toEqual(EMAIL_ROUTES);
    // Everybody who works with leads reads the articles, managers write them. Tested in crm-articles.
    expect(routesOf(ArticlesController).sort()).toEqual(['DELETE :id', 'GET /', 'POST /', 'PUT :id']);
    // The chat boxes of the website: only who may change the setup. Tested in crm-site-chat.
    expect(routesOf(SiteChatsController).sort()).toEqual(['GET /', 'POST /', 'PUT :id']);
    expect(routesOf(MarketplacesController).sort()).toEqual(MARKETPLACE_ROUTES);
    // Only the Owner. Tested in crm-erasure.
    expect(routesOf(ErasureController).sort()).toEqual(['GET erasures', 'GET people/:id/erase', 'POST people/:id/erase']);
    // Tested in crm-import-more.
    expect(routesOf(ListExportsController).sort()).toEqual(['GET deals/export', 'GET people/export']);
    // The same class as for leads, over `visibleDeals`. Tested in crm-deal-work.
    expect(routesOf(DealCommentsController).sort()).toEqual(Object.keys(COMMENTS).sort());
    // And over `visibleTickets`. Tested in crm-service-desk.
    expect(routesOf(TicketCommentsController).sort()).toEqual(Object.keys(COMMENTS).sort());
    expect(routesOf(PeopleController).sort()).toEqual(PEOPLE_ROUTES);
    // Only whoever manages the shop. Tested in crm-merge.
    expect(routesOf(MergeController).sort()).toEqual(['POST deals/merge', 'POST leads/merge']);
    // Targets and who stands where (#1173). Tested in crm-targets.
    expect(routesOf(TargetsController).sort()).toEqual(['GET performance', 'GET targets', 'PUT targets']);
    // Only names of boxes, each person's own. Tested in crm-targets.
    expect(routesOf(MyDashboardController).sort()).toEqual(['GET /', 'PUT /']);
    // Figures of one shop, for whoever manages it. Tested in crm-insights.
    expect(routesOf(InsightsController)).toEqual(['GET /']);
  });

  it.each([...Object.entries(ONE_LEAD), ...Object.entries(COMMENTS)])('%s: a lead of a colleague, of another shop and of another company is not found', async (_route, { path, body }) => {
    if (!E2E_DB_ENABLED) return;
    const [method] = _route.toLowerCase().split(' ') as ['get'];
    for (const other of [arun, meera]) await crm.call(other.token, method, path(hidden), 404, body);
    // The same words as for a lead that never was.
    const never = { id: '00000000-0000-4000-8000-00000000000a', followUpId: '00000000-0000-4000-8000-00000000000a' };
    const [real, none] = [await crm.call(arun.token, method, path(hidden), 404, body), await crm.call(arun.token, method, path(never), 404, body)];
    expect(real.message).toBe(none.message);
  });

  it.each(Object.entries(LISTS))('%s says nothing about it', async (_route, path) => {
    if (!E2E_DB_ENABLED) return;
    for (const other of [arun, meera]) expect(JSON.stringify(await crm.call(other.token, 'get', path, 200))).not.toMatch(/Secret|22233/);
    if (_route !== 'GET my-day') expect(JSON.stringify(await crm.call(priya.token, 'get', path, 200))).toMatch(/Secret/);
  });

  it('another company finds nothing, also with the full right', async () => {
    if (!E2E_DB_ENABLED) return;
    const other = await crmCompany(app);
    await other.publish({ features: WITH_SCORING });
    for (const [route, { path, body }] of [...Object.entries(ONE_LEAD), ...Object.entries(COMMENTS)]) await other.call(other.owner.token, route.toLowerCase().split(' ')[0] as 'get', path(hidden), 404, body);
    for (const path of Object.values(LISTS)) expect(JSON.stringify(await other.call(other.owner.token, 'get', path, 200))).not.toMatch(/Secret|22233/);
    // Not even that the number is known.
    expect(await other.call(other.owner.token, 'get', '/crm/leads/check?phone=9811122233', 200)).toMatchObject({ valid: true, knownElsewhere: false, colleague: false });
  });

  it('figures count only what the person sees', async () => {
    if (!E2E_DB_ENABLED) return;
    expect((await crm.call(arun.token, 'get', '/crm/leads/summary', 200)).open).toBe(0);
    expect(await crm.call(arun.token, 'get', '/crm/dashboard', 200)).toMatchObject({ open: 0, statuses: expect.not.arrayContaining([expect.objectContaining({ leads: 1 })]) });
    expect((await crm.call(priya.token, 'get', '/crm/leads/summary', 200)).open).toBe(1);
    expect(await crm.call(crm.owner.token, 'get', '/crm/dashboard', 200)).toMatchObject({ open: 1 });
  });

  it('a colleague is told that somebody works with the person; another shop only that the person is known', async () => {
    if (!E2E_DB_ENABLED) return;
    expect(await crm.call(arun.token, 'get', '/crm/leads/check?phone=%2B919811122233', 200)).toEqual({ valid: true, leads: [], colleague: true, knownElsewhere: false });
    expect(await crm.call(meera.token, 'get', '/crm/leads/check?phone=09811122233', 200)).toEqual({ valid: true, leads: [], colleague: false, knownElsewhere: true });
    // The other shop adds its own lead of the same person and still sees only its own words.
    const theirs = await crm.lead(meera.token, { name: 'S. Person', phone: '9811122233', shopId: crm.shopB, need: 'A lamp' });
    expect(theirs).toMatchObject({ name: 'S. Person', organisation: null, knownElsewhere: true, otherLeads: [] });
    expect(JSON.stringify(theirs)).not.toMatch(/Secret/);
  });

  it('two colleagues who find the same person do not read or change each other\'s words', async () => {
    if (!E2E_DB_ENABLED) return;
    const own = await crm.lead(arun.token, { name: 'S P', phone: '+91 98111 22233', need: 'Something else' });
    expect(own).toMatchObject({ name: 'S P', email: null, organisation: null });
    await crm.call(arun.token, 'patch', `/crm/leads/${own.id}`, 200, { name: 'Renamed by Arun', city: 'Salem' });
    expect(await crm.call(priya.token, 'get', `/crm/leads/${hidden.id}`, 200)).toMatchObject({ name: 'Secret Person', city: null });
    // The manager sees both and makes them one.
    const all = (await crm.call(crm.owner.token, 'get', `/crm/people?q=98111`, 200)).items.filter((one: Json) => one.shop.id === crm.shopA);
    expect(all.map((one: Json) => one.name).sort()).toEqual(['Renamed by Arun', 'Secret Person']);
  });

  it('a search does not tell a number that only another shop wrote down', async () => {
    if (!E2E_DB_ENABLED) return;
    await crm.lead(priya.token, { name: 'Two Ways', phone: '9822233344', email: 'two@example.com' });
    const theirs = await crm.lead(meera.token, { name: 'Two', phone: undefined, email: 'two@example.com', shopId: crm.shopB });
    expect((await crm.call(meera.token, 'get', '/crm/leads?q=two%40example', 200)).items.map((one: Json) => one.id)).toEqual([theirs.id]);
    expect((await crm.call(meera.token, 'get', '/crm/leads?q=98222', 200)).items).toEqual([]);
    expect((await crm.call(priya.token, 'get', '/crm/leads?q=098222%2033344', 200)).items).toHaveLength(1);
  });

  it('a permission given to one shop is not told to another, a stop counts for both', async () => {
    if (!E2E_DB_ENABLED) return;
    const phone = '9833344455';
    const promotion = (lead: Json) => lead.permissions.find((one: Json) => one.purpose === 'PROMOTION').state;
    const first = await crm.lead(priya.token, { phone, agreed: [{ channel: 'WHATSAPP', purpose: 'PROMOTION' }] });
    const second = await crm.lead(meera.token, { phone, shopId: crm.shopB });
    expect([promotion(first), promotion(second)]).toEqual(['YES', 'UNKNOWN']);
    await crm.call(meera.token, 'post', `/crm/leads/${second.id}/permissions`, 200, { given: false, agreed: [{ channel: 'WHATSAPP', purpose: 'PROMOTION' }] });
    expect(promotion(await crm.call(priya.token, 'get', `/crm/leads/${first.id}`, 200))).toBe('NO');
  });

  it('rights beyond the own leads are asked for by the route', async () => {
    if (!E2E_DB_ENABLED) return;
    await crm.call(arun.token, 'get', '/crm/leads/export', 403);
    await crm.call(arun.token, 'post', '/crm/people/merge', 403, { keepId: hidden.contactId, otherId: hidden.contactId });
    await crm.call(arun.token, 'post', `/crm/leads/${hidden.id}/shop`, 403, { shopId: crm.shopA });
    await crm.call(meera.token, 'get', `/crm/shops/${crm.shopA}/people`, 403);
    expect(await crm.call(arun.token, 'get', `/crm/shops/${crm.shopA}/people`, 200)).toEqual([{ id: arun.id, name: 'Arun' }]);
    const viewer = await crm.person('Vera', crm.shopA, 'VIEWER');
    await crm.call(viewer.token, 'get', '/crm/leads', 403);
    const file = await crm.send(crm.owner.token, 'get', '/crm/leads/export');
    expect(file.text).toContain('Secret Person');
  });

  it('the owner of the company sees every shop, and a free lead is everybody\'s in its shop only', async () => {
    if (!E2E_DB_ENABLED) return;
    await crm.call(crm.owner.token, 'get', `/crm/leads/${hidden.id}`, 200);
    const free = await crm.lead(crm.owner.token, { name: 'Free One', owner: 'rule' });
    expect(free.owner).toBeNull();
    await crm.call(arun.token, 'get', `/crm/leads/${free.id}`, 200);
    await crm.call(meera.token, 'get', `/crm/leads/${free.id}`, 404);
    // Whoever takes it first has it; a colleague cannot see it any more.
    expect((await crm.call(arun.token, 'post', `/crm/leads/${free.id}/owner`, 200, { ownerId: arun.id })).owner.name).toBe('Arun');
    await crm.call(priya.token, 'post', `/crm/leads/${free.id}/owner`, 404, { ownerId: priya.id });
    // A salesperson gives nothing to others.
    await crm.call(arun.token, 'post', `/crm/leads/${free.id}/owner`, 403, { ownerId: priya.id });
  });

  it('a lead whose owner left is free again for the shop', async () => {
    if (!E2E_DB_ENABLED) return;
    const leaver = await crm.person('Leo');
    const lead = await crm.lead(leaver.token, { name: 'Left Behind' });
    await crm.call(arun.token, 'get', `/crm/leads/${lead.id}`, 404);
    await crm.prisma.companyMembership.updateMany({ where: { userId: leaver.id }, data: { status: 'REMOVED' } });
    expect((await crm.call(arun.token, 'get', '/crm/leads?view=unassigned', 200)).items.map((one: Json) => one.name)).toContain('Left Behind');
    expect((await crm.call(arun.token, 'post', `/crm/leads/${lead.id}/owner`, 200, { ownerId: arun.id })).owner.name).toBe('Arun');
  });
});

import { randomUUID } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { businessDate } from '../../common/utils/business-date';
import { restoreMore } from './crm-backup-more';

/**
 * The CRM in a workspace backup (#1091). An older file has none of these lists.
 *
 * One imported list writes thousands of leads with several events each, so these lists are read in pages and have
 * limits of their own: with the 5,000 rows of the other lists, one large import would stop the whole backup of a shop.
 */
export const CRM_LIMITS = {
  crmSetupVersions: 5_000,
  crmPeople: 100_000,
  crmContactPoints: 200_000,
  crmContactPermissions: 300_000,
  crmOrganisations: 100_000,
  crmContacts: 100_000,
  crmImports: 5_000,
  crmLeads: 100_000,
  crmActivities: 300_000,
  crmLeadEvents: 300_000,
  crmLeadScores: 300_000,
  crmDeals: 100_000,
  crmDealItems: 300_000,
  crmDealEvents: 300_000,
  crmReports: 500,
  crmConversations: 100_000,
  crmPeriods: 100_000,
  crmMessages: 100_000,
  crmQuickReplies: 5_000,
  crmWaTemplates: 5_000,
  crmEmailTemplates: 5_000,
  crmForms: 5_000,
  crmFormVersions: 20_000,
  crmSubmissions: 100_000,
  crmSegments: 5_000,
  crmCampaigns: 5_000,
  crmCampaignRecipients: 100_000,
  crmCareRules: 5_000,
  crmCareItems: 100_000,
  crmFeedback: 100_000,
  crmComplaints: 100_000,
  crmReferrals: 100_000,
  crmTasks: 100_000,
  crmDealContacts: 100_000,
  crmNotSame: 100_000,
  crmBookingPages: 5_000,
  crmMeetings: 100_000,
  crmMeetingPeople: 200_000,
  crmVisits: 100_000,
  crmLoyaltyEntries: 300_000,
  crmTargets: 100_000,
  crmDashboards: 5_000,
  crmAutomationRuns: 50_000,
  crmAutomationSteps: 100_000,
  crmSiteChats: 500,
  crmArticles: 5_000,
} as const;
/**
 * Lists that only grow. Of these the newest rows go into the file, so that a shop with many chats still gets a backup;
 * of every other list a file holds everything or is not made. The value is the moment that says what is newest.
 */
const NEWEST: Partial<Record<CrmEntity, string>> = { crmMessages: 'at', crmCampaignRecipients: 'createdAt', crmAutomationRuns: 'createdAt', crmAutomationSteps: 'createdAt' };
export type CrmEntity = keyof typeof CRM_LIMITS;
const ENTITIES = Object.keys(CRM_LIMITS) as CrmEntity[];
type Row = Record<string, unknown>;
export type CrmBackup = Record<CrmEntity, Row[]>;

type Table = { count(args: unknown): Promise<number>; findFirst(args: unknown): Promise<Row | null>; findMany(args: unknown): Promise<(Row & { id: string })[]>; createMany(args: { data: Row[] }): Promise<unknown>; update(args: unknown): Promise<unknown> };
const table = (db: object, entity: CrmEntity): Table => {
  const model = { crmSetupVersions: 'crmSetupVersion', crmPeople: 'crmPerson', crmContactPoints: 'crmContactPoint', crmContactPermissions: 'crmContactPermission', crmOrganisations: 'crmOrganisation', crmContacts: 'crmContact', crmImports: 'crmImport', crmLeads: 'crmLead', crmActivities: 'crmActivity', crmLeadEvents: 'crmLeadEvent', crmLeadScores: 'crmLeadScore', crmDeals: 'crmDeal', crmDealItems: 'crmDealItem', crmDealEvents: 'crmDealEvent', crmReports: 'crmReport',
    crmConversations: 'crmConversation', crmPeriods: 'crmPeriod', crmMessages: 'crmMessage', crmQuickReplies: 'crmQuickReply', crmWaTemplates: 'crmWaTemplate', crmEmailTemplates: 'crmEmailTemplate', crmForms: 'crmForm', crmFormVersions: 'crmFormVersion', crmSubmissions: 'crmSubmission', crmSegments: 'crmSegment', crmCampaigns: 'crmCampaign',
    crmCampaignRecipients: 'crmCampaignRecipient', crmCareRules: 'crmCareRule', crmCareItems: 'crmCareItem', crmFeedback: 'crmFeedback', crmComplaints: 'crmComplaint', crmReferrals: 'crmReferral', crmTasks: 'crmTask', crmDealContacts: 'crmDealContact', crmNotSame: 'crmNotSame', crmBookingPages: 'crmBookingPage', crmMeetings: 'crmMeeting', crmMeetingPeople: 'crmMeetingPerson', crmVisits: 'crmVisit', crmLoyaltyEntries: 'crmLoyaltyEntry', crmTargets: 'crmTarget', crmDashboards: 'crmDashboard', crmAutomationRuns: 'crmAutomationRun', crmAutomationSteps: 'crmAutomationStep', crmSiteChats: 'crmSiteChat', crmArticles: 'crmArticle' }[entity];
  return (db as Record<string, Table>)[model];
};

const PAGE = 5_000;

/** From which moment on the newest rows of a list that only grows fit into the file. Nothing when all of them do. */
async function newest(db: object, companyId: string, entity: CrmEntity): Promise<Row> {
  const moment = NEWEST[entity];
  if (!moment || (await table(db, entity).count({ where: { companyId } })) <= CRM_LIMITS[entity]) return {};
  // The one behind the last that fits: everything later than it does, also when several have the same moment.
  const first = await table(db, entity).findFirst({ where: { companyId }, orderBy: { [moment]: 'desc' }, skip: CRM_LIMITS[entity], select: { [moment]: true } });
  return first ? { [moment]: { gt: first[moment] } } : {};
}

export async function exportCrm(db: object, companyId: string): Promise<CrmBackup> {
  const out = {} as CrmBackup;
  for (const entity of ENTITIES) {
    const rows: Row[] = [];
    const since = await newest(db, companyId, entity);
    for (let after: string | undefined; ; ) {
      const page = await table(db, entity).findMany({ where: { companyId, ...since, ...(after ? { id: { gt: after } } : {}) }, orderBy: { id: 'asc' }, take: PAGE });
      rows.push(...page);
      if (rows.length > CRM_LIMITS[entity]) throw new BadRequestException(`Tenant backup exceeds the supported ${CRM_LIMITS[entity]}-row limit of ${entity}; no partial backup was produced`);
      if (page.length < PAGE) break;
      after = page[page.length - 1].id;
    }
    out[entity] = rows;
  }
  return out;
}

/** Whether the CRM lists of a file can be read. A file from before the CRM has none. */
export function crmListsAreValid(payload: Partial<Record<CrmEntity, unknown>>): boolean {
  return ENTITIES.every((entity) => {
    const rows = payload[entity];
    return rows === undefined || (Array.isArray(rows) && rows.length <= CRM_LIMITS[entity] && rows.every((row) => row && typeof row === 'object' && !Array.isArray(row)));
  });
}

export const crmRows = (payload: Partial<CrmBackup>): number => ENTITIES.reduce((sum, entity) => sum + (payload[entity]?.length ?? 0), 0);

type Ids = ReadonlyMap<string, string>;
const day = (value: unknown) => (value ? new Date(String(value)) : null);

/**
 * Puts the CRM of a file into an empty company, with new ids. Shops and customers have theirs already.
 * Somebody who is not a member of the company owns and wrote nothing in it. Returns the new id of each lead.
 */
export async function restoreCrm(tx: Prisma.TransactionClient, companyId: string, payload: Partial<CrmBackup>, { shops, customers, products }: { shops: Ids; customers: Ids; products: Ids }): Promise<{ leads: Map<string, string>; deals: Map<string, string> }> {
  const list = (entity: CrmEntity) => payload[entity] ?? [];
  const newIds = (entity: CrmEntity) => new Map(list(entity).map((row) => [String(row.id), randomUUID() as string]));
  const [people, points, organisations, contacts, imports, leads] = (['crmPeople', 'crmContactPoints', 'crmOrganisations', 'crmContacts', 'crmImports', 'crmLeads'] as const).map(newIds);
  const members = new Set((await tx.companyMembership.findMany({ where: { companyId }, select: { userId: true } })).map((one) => one.userId));
  const to = (ids: Ids, value: unknown): string | null => (value ? (ids.get(String(value)) ?? null) : null);
  const member = (value: unknown): string | null => (members.has(String(value)) ? String(value) : null);
  const add = async (entity: CrmEntity, rows: Row[]) => {
    for (let at = 0; at < rows.length; at += 1_000) await table(tx, entity).createMany({ data: rows.slice(at, at + 1_000).map((row) => ({ ...row, companyId })) });
  };

  await add('crmSetupVersions', list('crmSetupVersions').map((row) => ({
    version: Number(row.version), basedOn: Number(row.basedOn ?? 0), state: row.state, revision: Number(row.revision ?? 1), reason: row.reason ?? null, document: movedSetup(row.document as Row, shops, members),
    createdById: member(row.createdById), publishedById: member(row.publishedById), publishedAt: day(row.publishedAt), createdAt: day(row.createdAt) ?? new Date(),
  })));

  // A saved report comes back without its emails: nothing is sent until somebody sets it again.
  const reports = newIds('crmReports');
  await add('crmReports', list('crmReports').map((row) => ({
    id: reports.get(String(row.id)), name: row.name, definition: row.definition, sharedRoles: row.sharedRoles ?? [], onDashboard: row.onDashboard === true, createdById: member(row.createdById), createdAt: day(row.createdAt) ?? new Date(),
  })));

  await add('crmPeople', list('crmPeople').map((row) => ({ id: people.get(String(row.id)), createdAt: day(row.createdAt) ?? new Date() })));
  for (const row of list('crmPeople')) if (row.mergedIntoId) await tx.crmPerson.update({ where: { id: people.get(String(row.id)) }, data: { mergedIntoId: to(people, row.mergedIntoId) } });
  await add('crmContactPoints', list('crmContactPoints').flatMap((row) => {
    const personId = to(people, row.personId);
    return personId ? [{ id: points.get(String(row.id)), personId, kind: row.kind, value: row.value, createdAt: day(row.createdAt) ?? new Date() }] : [];
  }));
  // With their own times: the latest entry counts, so a stop has to stay later than the yes before it.
  await add('crmContactPermissions', list('crmContactPermissions').flatMap((row) => {
    const contactPointId = to(points, row.contactPointId);
    return contactPointId
      ? [{ contactPointId, shopId: to(shops, row.shopId), channel: row.channel, purpose: row.purpose, given: row.given, basis: row.basis, text: row.text, textVersion: Number(row.textVersion ?? 1), source: movedSource(row.source, imports), proof: row.proof ?? null, validUntil: day(row.validUntil), createdById: member(row.createdById), createdAt: day(row.createdAt) ?? new Date() }]
      : [];
  }));

  /** What belonged to a shop that did not come back does not become the company's. */
  const lostShop = (row: Row) => Boolean(row.shopId) && !shops.has(String(row.shopId));
  await add('crmOrganisations', list('crmOrganisations').filter((row) => !lostShop(row)).map((row) => ({ id: organisations.get(String(row.id)), shopId: to(shops, row.shopId), name: row.name, gstin: row.gstin ?? null, city: row.city ?? null, answers: row.answers ?? {}, ownerId: member(row.ownerId), createdById: member(row.createdById), createdAt: day(row.createdAt) ?? new Date() })));
  const keptOrganisations = new Set(list('crmOrganisations').filter((row) => !lostShop(row)).map((row) => String(row.id)));
  for (const row of list('crmOrganisations')) if (row.parentId && keptOrganisations.has(String(row.id)) && keptOrganisations.has(String(row.parentId))) await tx.crmOrganisation.update({ where: { id: organisations.get(String(row.id)) }, data: { parentId: to(organisations, row.parentId) } });
  const keptContacts = list('crmContacts').filter((row) => !lostShop(row) && people.has(String(row.personId)));
  await add('crmContacts', keptContacts.map((row) => ({
    id: contacts.get(String(row.id)), shopId: to(shops, row.shopId), personId: to(people, row.personId), organisationId: to(organisations, row.organisationId), customerId: to(customers, row.customerId),
    name: row.name, phone: row.phone ?? null, phoneDigits: row.phoneDigits ?? null, email: row.email ?? null, city: row.city ?? null, birthDay: row.birthDay ?? null, birthMonth: row.birthMonth ?? null, birthYear: row.birthYear ?? null, answers: row.answers ?? {}, ownerId: member(row.ownerId), createdById: member(row.createdById), createdAt: day(row.createdAt) ?? new Date(),
  })));
  await add('crmImports', list('crmImports').filter((row) => !lostShop(row)).map((row) => ({
    id: imports.get(String(row.id)), shopId: to(shops, row.shopId), key: row.key, checksum: row.checksum, fileName: row.fileName, what: row.what ?? 'leads', rows: Number(row.rows), added: Number(row.added), known: Number(row.known), skipped: Number(row.skipped),
    takenBackAt: day(row.takenBackAt), createdById: member(row.createdById), createdAt: day(row.createdAt) ?? new Date(),
  })));

  const contactIds = new Set(keptContacts.map((row) => String(row.id)));
  const keptLeads = list('crmLeads').filter((row) => !lostShop(row) && contactIds.has(String(row.contactId)) && people.has(String(row.personId)));
  const leadIds = new Map(keptLeads.map((row) => [String(row.id), leads.get(String(row.id))!]));
  await add('crmLeads', keptLeads.map((row) => ({
    id: leadIds.get(String(row.id)), shopId: to(shops, row.shopId), personId: to(people, row.personId), contactId: to(contacts, row.contactId), customerId: to(customers, row.customerId), importId: to(imports, row.importId),
    need: row.need ?? '', productGroup: row.productGroup ?? null, quantity: row.quantity ?? null, budget: row.budget ?? null, neededBy: day(row.neededBy), answers: row.answers ?? {},
    statusKey: row.statusKey, statusKind: row.statusKind, statusAt: day(row.statusAt) ?? new Date(), closedReason: row.closedReason ?? null, ownerId: member(row.ownerId), sourceKey: row.sourceKey, latestSourceKey: row.latestSourceKey, campaign: row.campaign ?? null,
    enquiryAt: day(row.enquiryAt) ?? new Date(), nextFollowUpAt: day(row.nextFollowUpAt), firstContactAt: day(row.firstContactAt), convertedAt: day(row.convertedAt), createdById: member(row.createdById), createdAt: day(row.createdAt) ?? new Date(),
    temperature: row.temperature ?? null, points: row.points ?? null, marks: row.marks ?? [], labels: row.labels ?? [], verify: row.verify ?? null, deletedAt: day(row.deletedAt), deletedById: member(row.deletedById),
  })));
  for (const row of keptLeads) if (row.previousLeadId && leadIds.has(String(row.previousLeadId))) await tx.crmLead.update({ where: { id: leadIds.get(String(row.id)) }, data: { previousLeadId: to(leadIds, row.previousLeadId) } });

  const ofLead = (row: Row) => leadIds.has(String(row.leadId));
  // What comes back has happened already: no automation may act on it again.
  const seen = new Date();
  await add('crmActivities', list('crmActivities').filter(ofLead).map((row) => ({
    leadId: to(leadIds, row.leadId), type: row.type, outcome: row.outcome ?? null, body: row.body ?? null, dueAt: day(row.dueAt), doneAt: day(row.doneAt), remindedAt: day(row.remindedAt), createdById: member(row.createdById), createdAt: day(row.createdAt) ?? new Date(), autoSeenAt: seen,
  })));
  await add('crmLeadEvents', list('crmLeadEvents').filter(ofLead).map((row) => {
    const data = (row.data ?? {}) as Row;
    return {
      leadId: to(leadIds, row.leadId), type: row.type, fromStatusKey: row.fromStatusKey ?? null, toStatusKey: row.toStatusKey ?? null, rule: row.rule ?? null, undoneAt: day(row.undoneAt), actorId: member(row.actorId), createdAt: day(row.createdAt) ?? new Date(), autoSeenAt: seen,
      data: 'customerId' in data ? { ...data, customerId: to(customers, data.customerId) } : data,
    };
  }));
  await add('crmLeadScores', list('crmLeadScores').filter(ofLead).map((row) => ({
    leadId: to(leadIds, row.leadId), temperature: row.temperature, points: Number(row.points), reason: row.reason, nextStep: row.nextStep ?? null, signals: row.signals, facts: row.facts, marks: row.marks ?? [], model: row.model, promptVersion: row.promptVersion, createdAt: day(row.createdAt) ?? new Date(),
  })));

  const keptDeals = list('crmDeals').filter((row) => to(shops, row.shopId) && contactIds.has(String(row.contactId)));
  const dealIds = new Map(keptDeals.map((row) => [String(row.id), randomUUID() as string]));
  await add('crmDeals', keptDeals.map((row) => ({
    id: dealIds.get(String(row.id)), shopId: to(shops, row.shopId), contactId: to(contacts, row.contactId), leadId: to(leadIds, row.leadId), ownerId: member(row.ownerId), title: row.title,
    pipelineKey: row.pipelineKey, stageKey: row.stageKey, stageKind: row.stageKind, value: row.value ?? null, expectedOn: day(row.expectedOn), answers: row.answers ?? {}, lostReason: row.lostReason ?? null, lostNote: row.lostNote ?? null,
    stageAt: day(row.stageAt) ?? new Date(), closedAt: day(row.closedAt), deletedAt: day(row.deletedAt), deletedById: member(row.deletedById), createdById: member(row.createdById), createdAt: day(row.createdAt) ?? new Date(),
  })));
  const ofDeal = (row: Row) => dealIds.has(String(row.dealId));
  await add('crmDealItems', list('crmDealItems').filter(ofDeal).map((row) => ({ dealId: to(dealIds, row.dealId), productId: to(products, row.productId), name: row.name, quantity: row.quantity, price: row.price ?? null, listPrice: row.listPrice ?? null, position: Number(row.position ?? 0) })));
  await add('crmDealEvents', list('crmDealEvents').filter((row) => ofDeal(row) && to(shops, row.shopId)).map((row) => ({
    dealId: to(dealIds, row.dealId), type: row.type, pipelineKey: row.pipelineKey, fromStageKey: row.fromStageKey ?? null, stageKey: row.stageKey, stageName: row.stageName, stageKind: row.stageKind, chance: Number(row.chance),
    value: row.value ?? null, shopId: to(shops, row.shopId), ownerId: member(row.ownerId), data: row.data ?? {}, actorId: member(row.actorId), sourceKey: row.sourceKey ?? null, createdAt: day(row.createdAt) ?? new Date(), autoSeenAt: seen,
  })));
  const present = (ids: Ids, rows: Row[]) => new Map(rows.map((row) => [String(row.id), ids.get(String(row.id))!]));
  await restoreMore({ list, add, to, member, shops, customers, reports, people, leads: leadIds, deals: dealIds, contacts: present(contacts, keptContacts), organisations: present(organisations, list('crmOrganisations').filter((row) => keptOrganisations.has(String(row.id)))) });
  return { leads: leadIds, deals: dealIds };
}

/**
 * Points, once the invoices of the file have their new ids. They are not worked out again (`rate` is left out), because the
 * returns that took points off are not in the file; the key keeps a sale from being counted a second time.
 */
export async function restoreLoyalty(tx: Prisma.TransactionClient, companyId: string, payload: Partial<CrmBackup>, { shops, customers, invoices }: { shops: Ids; customers: Ids; invoices: Ids }): Promise<void> {
  const members = new Set((await tx.companyMembership.findMany({ where: { companyId }, select: { userId: true } })).map((one) => one.userId));
  const keyOf = (row: Row) => {
    const [what, id] = String(row.sourceKey).split(':', 2) as [string, string | undefined];
    const now = what === 'invoice' ? invoices.get(id ?? '') : what === 'referral' ? customers.get(id ?? '') : undefined;
    return now ? `${what}:${now}` : `restored:${randomUUID()}`;
  };
  const rows = (payload.crmLoyaltyEntries ?? []).filter((row) => shops.has(String(row.shopId)) && customers.has(String(row.customerId))).map((row) => ({
    companyId, shopId: shops.get(String(row.shopId))!, customerId: customers.get(String(row.customerId))!, kind: String(row.kind), points: Number(row.points), onDay: day(row.onDay) ?? new Date(), expiresOn: day(row.expiresOn), sourceKey: keyOf(row), about: String(row.about ?? ''),
    note: (row.note as string | null) ?? null, createdById: members.has(String(row.createdById)) ? String(row.createdById) : null, createdAt: day(row.createdAt) ?? new Date(),
  }));
  for (let at = 0; at < rows.length; at += 1_000) await tx.crmLoyaltyEntry.createMany({ data: rows.slice(at, at + 1_000), skipDuplicates: true });
}

/** An import marks what it wrote with its own id, and taking it back looks for that mark. */
function movedSource(source: unknown, imports: Ids): unknown {
  const old = /^Import (.+)$/.exec(String(source))?.[1];
  return old && imports.has(old) ? `Import ${imports.get(old)}` : source;
}

/** The setup with the new shops. A rule for shops or people that are gone goes too: without them it would mean everybody. */
function movedSetup(document: Row, shops: Ids, members: ReadonlySet<string>): Row {
  type Rule = { shopIds: string[]; userIds: string[] };
  const assignment = ((document.assignment ?? []) as Rule[]).flatMap((rule) => {
    const [shopIds, userIds] = [rule.shopIds.flatMap((id) => shops.get(id) ?? []), rule.userIds.filter((id) => members.has(id))];
    return userIds.length === 0 || (rule.shopIds.length > 0 && shopIds.length === 0) ? [] : [{ ...rule, shopIds, userIds }];
  });
  // Nobody can say yes who is not here; a rule with nobody left would hold every deal for ever.
  const dealRules = ((document.dealRules ?? []) as { approverIds: string[] }[]).flatMap((rule) => {
    const approverIds = rule.approverIds.filter((id) => members.has(id));
    return approverIds.length > 0 ? [{ ...rule, approverIds }] : [];
  });
  // Customer groups are not in the file.
  // Points that were counted come with the file. Older sales do not count again: of what came back, and of balances taken
  // on from another system, the file says too little.
  const loyalty = document.loyalty as { startsOn: string | null } | undefined;
  const today = businessDate(new Date()).toISOString().slice(0, 10);
  const whatsapp = document.whatsapp as { shopId: string | null } | undefined;
  // Automations come back switched off: they name people, messages and connections, and they act by themselves.
  const automations = document.automations as Row[] | undefined;
  return { ...document, assignment, ...(loyalty?.startsOn && loyalty.startsOn < today ? { loyalty: { ...loyalty, startsOn: today } } : {}), ...(document.dealRules ? { dealRules } : {}), ...(automations ? { automations: automations.map((one) => ({ ...one, active: false, activeSince: null })) } : {}), conversion: { ...(document.conversion as Row), customerGroupId: null }, ...(whatsapp ? { whatsapp: { ...whatsapp, shopId: (whatsapp.shopId && shops.get(whatsapp.shopId)) || null } } : {}) };
}

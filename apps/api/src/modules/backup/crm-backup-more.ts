import { randomBytes, randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { ERASURE_SALT } from '../crm/erasure/erased-points';
import { saysPoint } from '../crm/erasure/says-point';
import type { CrmEntity } from './crm-backup';

type Row = Record<string, unknown>;
type Ids = ReadonlyMap<string, string>;

/** What the first part of a restore made, and the tools it worked with. */
export type Restored = {
  list: (entity: CrmEntity) => Row[];
  add: (entity: CrmEntity, rows: Row[]) => Promise<void>;
  to: (ids: Ids, value: unknown) => string | null;
  member: (value: unknown) => string | null;
  shops: Ids; customers: Ids; reports: Ids; people: Ids; contacts: Ids; organisations: Ids; leads: Ids; deals: Ids;
};

const day = (value: unknown) => (value ? new Date(String(value)) : null);
const made = (row: Row) => day(row.createdAt) ?? new Date();
const CAME_BACK = 'It came back from a backup';

/**
 * The rest of the CRM (#1171): chats, forms and what was sent in, campaigns, the work after a sale, templates, tasks and
 * the history of automations. Nothing of it starts anything: what was running comes back stopped, forms come back closed
 * with a new address, and files are not in a backup. Connections (Meta pages, marketplaces, secrets) have to be made again.
 */
export async function restoreMore({ list, add, to, member, shops, customers, reports, people, contacts, organisations, leads, deals }: Restored): Promise<void> {
  const seen = new Date();
  const ids = (rows: Row[]) => new Map(rows.map((row) => [String(row.id), randomUUID() as string]));
  /** Of a shop that is not there any more, or never had one. */
  const inShop = (row: Row) => to(shops, row.shopId) !== null;

  // ── chats ─────────────────────────────────────────────────────────────────
  const talks = list('crmConversations').filter((row) => people.has(String(row.personId)));
  const talkIds = ids(talks);
  await add('crmConversations', talks.map((row) => ({ id: talkIds.get(String(row.id)), channel: row.channel, account: row.account, address: row.address, personId: to(people, row.personId), profileName: row.profileName ?? null, lastInboundAt: day(row.lastInboundAt), createdAt: made(row) })));
  const parts = list('crmPeriods').filter((row) => talkIds.has(String(row.conversationId)) && (!row.shopId || inShop(row)));
  const partIds = ids(parts);
  await add('crmPeriods', parts.map((row) => ({
    id: partIds.get(String(row.id)), conversationId: to(talkIds, row.conversationId), shopId: to(shops, row.shopId), ownerId: member(row.ownerId), contactId: to(contacts, row.contactId), leadId: to(leads, row.leadId), state: row.state, labels: row.labels ?? [],
    waitingSince: day(row.waitingSince), lastMessageAt: day(row.lastMessageAt) ?? new Date(), sharesEarlier: row.sharesEarlier === true, startedAt: day(row.startedAt) ?? new Date(), endedAt: day(row.endedAt),
  })));
  await add('crmMessages', list('crmMessages').filter((row) => partIds.has(String(row.periodId)) && talkIds.has(String(row.conversationId))).map((row) => ({
    conversationId: to(talkIds, row.conversationId), periodId: to(partIds, row.periodId), direction: row.direction, kind: row.kind, body: row.body ?? '', externalId: row.externalId ?? null, status: row.status === 'SENDING' ? 'UNKNOWN' : row.status, error: row.error ?? null,
    sentById: member(row.sentById), byAi: row.byAi === true, at: day(row.at) ?? new Date(), mediaType: row.mediaType ?? null, fileName: row.fileName ?? null, sizeBytes: row.sizeBytes ?? null, autoSeenAt: seen, createdAt: made(row),
  })));
  // A chat box comes back closed, under a new address: the old one still belongs to the workspace this came from.
  await add('crmSiteChats', list('crmSiteChats').filter(inShop).map((row) => ({ shopId: to(shops, row.shopId), name: row.name, publicKey: randomBytes(24).toString('base64url'), active: false, colour: row.colour, greeting: row.greeting, consent: row.consent, origins: row.origins ?? [], createdById: member(row.createdById), createdAt: made(row) })));
  await add('crmArticles', list('crmArticles').map((row) => ({ title: row.title, body: row.body, labels: row.labels ?? [], createdById: member(row.createdById), createdAt: made(row) })));
  await add('crmQuickReplies', list('crmQuickReplies').filter((row) => !row.shopId || inShop(row)).map((row) => ({ shopId: to(shops, row.shopId), title: row.title, body: row.body, createdAt: made(row) })));

  // ── templates: of WhatsApp they belong to the number that was connected, so they wait for that to be connected again ──
  const templates = list('crmWaTemplates');
  const templateIds = ids(templates);
  await add('crmWaTemplates', templates.map((row) => ({ id: templateIds.get(String(row.id)), wabaId: row.wabaId, title: row.title, name: row.name, language: row.language, category: row.category, body: row.body, variables: row.variables ?? [], status: 'DISABLED', rejectedReason: CAME_BACK, createdById: member(row.createdById), createdAt: made(row) })));
  const emails = list('crmEmailTemplates');
  const emailIds = ids(emails);
  await add('crmEmailTemplates', emails.map((row) => ({ id: emailIds.get(String(row.id)), name: row.name, subject: row.subject, body: row.body, createdById: member(row.createdById), createdAt: made(row) })));

  // ── forms: the old address still belongs to the workspace this came from ──
  const forms = list('crmForms').filter(inShop);
  const formIds = ids(forms);
  await add('crmForms', forms.map((row) => ({ id: formIds.get(String(row.id)), shopId: to(shops, row.shopId), name: row.name, publicKey: randomBytes(24).toString('base64url'), waCode: row.waCode, sourceKey: row.sourceKey, campaign: row.campaign ?? null, active: false, version: Number(row.version ?? 1), createdById: member(row.createdById), createdAt: made(row) })));
  await add('crmFormVersions', list('crmFormVersions').filter((row) => formIds.has(String(row.formId))).map((row) => ({ formId: to(formIds, row.formId), version: Number(row.version), content: row.content, createdById: member(row.createdById), createdAt: made(row) })));
  // What came from a marketplace names its connection, which is not in the file: only which ones belong together stays.
  const doorIds = new Map([...formIds, ...list('crmSubmissions').filter((row) => row.via === 'MARKETPLACE').map((row) => [String(row.formId), randomUUID() as string] as const)]);
  await add('crmSubmissions', list('crmSubmissions').filter((row) => doorIds.has(String(row.formId)) && inShop(row)).map((row) => ({
    formId: to(doorIds, row.formId), shopId: to(shops, row.shopId), via: row.via, externalId: row.externalId, data: row.data ?? {}, isTest: row.isTest === true,
    // One that was not worked through yet would make a lead in the copy as well.
    state: row.state === 'NEW' ? 'FAILED' : row.state, attempts: Number(row.attempts ?? 0), personId: to(people, row.personId), leadId: to(leads, row.leadId), createdAt: made(row), processedAt: day(row.processedAt) ?? seen, autoSeenAt: seen,
  })));

  // ── campaigns and the work after a sale ───────────────────────────────────
  // A group by customer group means nobody here: those groups are not in the file.
  const segments = list('crmSegments').filter((row) => inShop(row) && !((row.definition as { all?: { kind: string }[] } | null)?.all ?? []).some((one) => one.kind === 'group'));
  const segmentIds = ids(segments);
  await add('crmSegments', segments.map((row) => ({ id: segmentIds.get(String(row.id)), shopId: to(shops, row.shopId), name: row.name, definition: row.definition, createdById: member(row.createdById), createdAt: made(row) })));
  const campaigns = list('crmCampaigns').filter(inShop);
  const started = (state: unknown) => state === 'RUNNING' || state === 'SCHEDULED';
  const campaignIds = ids(campaigns);
  await add('crmCampaigns', campaigns.map((row) => ({
    id: campaignIds.get(String(row.id)), shopId: to(shops, row.shopId), name: row.name, segmentId: to(segmentIds, row.segmentId), templateId: to(templateIds, row.templateId), windowDays: Number(row.windowDays ?? 30), state: started(row.state) ? 'STOPPED' : row.state, stopReason: started(row.state) ? CAME_BACK : (row.stopReason ?? null),
    channel: row.channel ?? 'WHATSAPP', emailTemplateId: to(emailIds, row.emailTemplateId), subject: row.subject ?? null, body: row.body ?? null, startAt: day(row.startAt),
    ...(row.definition ? { definition: row.definition } : {}), rate: row.rate ?? null, people: row.people ?? null, approvedById: member(row.approvedById), approvedAt: day(row.approvedAt), finishedAt: day(row.finishedAt), createdById: member(row.createdById), createdAt: made(row),
  })));
  const rules = list('crmCareRules').filter(inShop);
  const ruleIds = ids(rules);
  await add('crmCareRules', rules.map((row) => ({ id: ruleIds.get(String(row.id)), shopId: to(shops, row.shopId), name: row.name, kind: row.kind, category: row.category ?? '', days: Number(row.days), templateId: to(templateIds, row.templateId), active: false, stopReason: CAME_BACK, createdById: member(row.createdById), createdAt: made(row) })));
  const items = list('crmCareItems').filter((row) => inShop(row) && customers.has(String(row.customerId)));
  const itemIds = ids(items);
  const unsent = (state: unknown) => state === 'WAITING' || state === 'SENDING' || state === 'QUEUED';
  await add('crmCareItems', items.map((row) => ({ id: itemIds.get(String(row.id)), shopId: to(shops, row.shopId), ruleId: to(ruleIds, row.ruleId), kind: row.kind, customerId: to(customers, row.customerId), about: row.about, aboutDate: day(row.aboutDate), sourceKey: row.sourceKey, state: unsent(row.state) ? 'SKIPPED' : row.state, note: unsent(row.state) ? CAME_BACK : (row.note ?? null), doneById: member(row.doneById), doneAt: day(row.doneAt), createdAt: made(row) })));
  await add('crmCampaignRecipients', list('crmCampaignRecipients').filter((row) => inShop(row) && (campaignIds.has(String(row.campaignId)) || itemIds.has(String(row.careItemId)))).map((row) => ({
    campaignId: to(campaignIds, row.campaignId), careItemId: to(itemIds, row.careItemId), shopId: to(shops, row.shopId), customerId: to(customers, row.customerId), leadId: to(leads, row.leadId), name: row.name, address: row.address, state: unsent(row.state) ? 'SKIPPED' : row.state, note: unsent(row.state) ? CAME_BACK : (row.note ?? null), body: row.body ?? null,
    claimedAt: day(row.claimedAt), sentAt: day(row.sentAt), externalId: row.externalId ?? null, deliveredAt: day(row.deliveredAt), readAt: day(row.readAt), answeredAt: day(row.answeredAt), stoppedAt: day(row.stoppedAt), createdAt: made(row),
  })));
  const answers = list('crmFeedback').filter((row) => inShop(row) && itemIds.has(String(row.itemId)) && customers.has(String(row.customerId)));
  const answerIds = ids(answers);
  // The link that a customer got belongs to the workspace this came from.
  await add('crmFeedback', answers.map((row) => ({ id: answerIds.get(String(row.id)), shopId: to(shops, row.shopId), itemId: to(itemIds, row.itemId), customerId: to(customers, row.customerId), tokenHash: randomBytes(32).toString('hex'), rating: row.rating ?? null, words: row.words ?? null, answeredAt: day(row.answeredAt), expiresAt: day(row.expiresAt) ?? seen, createdAt: made(row) })));
  await add('crmComplaints', list('crmComplaints').filter((row) => inShop(row) && (row.contactId ? contacts.has(String(row.contactId)) : customers.has(String(row.customerId)))).map((row) => ({
    shopId: to(shops, row.shopId), customerId: to(customers, row.customerId), contactId: to(contacts, row.contactId), periodId: to(partIds, row.periodId), number: row.number ?? null, kind: row.kind ?? 'COMPLAINT', priority: row.priority ?? 'NORMAL',
    // A late one was raised where the file came from: nobody is told again in the copy.
    dueAt: day(row.dueAt), raisedAt: day(row.raisedAt) ?? (row.dueAt ? seen : null), openedAt: day(row.openedAt), customerNote: row.customerNote ?? null,
    feedbackId: to(answerIds, row.feedbackId), text: row.text, state: row.state, ownerId: member(row.ownerId), solution: row.solution ?? null, solvedAt: day(row.solvedAt), createdById: member(row.createdById), createdAt: made(row) })));
  await add('crmReferrals', list('crmReferrals').filter((row) => leads.has(String(row.leadId)) && customers.has(String(row.customerId))).map((row) => ({ leadId: to(leads, row.leadId), customerId: to(customers, row.customerId), createdById: member(row.createdById), createdAt: made(row) })));

  // ── tasks, and the people of a deal ───────────────────────────────────────
  const linked = { leadId: leads, dealId: deals, contactId: contacts, organisationId: organisations } as const;
  const tasks = list('crmTasks').filter((row) => inShop(row) && (Object.keys(linked) as (keyof typeof linked)[]).every((key) => !row[key] || linked[key].has(String(row[key]))));
  const taskIds = ids(tasks);
  await add('crmTasks', tasks.map((row) => ({
    id: taskIds.get(String(row.id)), shopId: to(shops, row.shopId), title: row.title, note: row.note ?? null, dueAt: day(row.dueAt) ?? new Date(), repeat: row.repeat ?? 'NONE', repeatDay: row.repeatDay ?? null, assigneeId: member(row.assigneeId), createdById: member(row.createdById), doneAt: day(row.doneAt), doneById: member(row.doneById), remindedAt: day(row.remindedAt),
    leadId: to(leads, row.leadId), dealId: to(deals, row.dealId), contactId: to(contacts, row.contactId), organisationId: to(organisations, row.organisationId), createdAt: made(row),
  })));
  await add('crmDealContacts', list('crmDealContacts').filter((row) => deals.has(String(row.dealId)) && contacts.has(String(row.contactId))).map((row) => ({ dealId: to(deals, row.dealId), contactId: to(contacts, row.contactId), role: row.role, createdAt: made(row) })));
  await add('crmNotSame', list('crmNotSame').flatMap((row) => {
    const [a, b] = [row.aId, row.bId].map((id) => to(contacts, id) ?? to(organisations, id)).sort();
    return a && b ? [{ aId: a, bId: b, createdById: member(row.createdById), createdAt: made(row) }] : [];
  }));

  // ── meetings and visits: the calendars of customers keep following the workspace this came from, so nothing is sent from here ──
  const pages = list('crmBookingPages').filter((row) => inShop(row) && formIds.has(String(row.formId)));
  const pageIds = ids(pages);
  await add('crmBookingPages', pages.map((row) => ({
    id: pageIds.get(String(row.id)), shopId: to(shops, row.shopId), formId: to(formIds, row.formId), publicKey: randomBytes(24).toString('base64url'), title: row.title, intro: row.intro ?? '', hostIds: ((row.hostIds ?? []) as unknown[]).flatMap((id) => member(id) ?? []),
    minutes: Number(row.minutes), gapMinutes: Number(row.gapMinutes ?? 0), noticeHours: Number(row.noticeHours ?? 0), daysAhead: Number(row.daysAhead ?? 14), place: row.place ?? null, link: row.link ?? null, active: false, createdById: member(row.createdById), createdAt: made(row),
  })));
  const about = { leadId: leads, dealId: deals, contactId: contacts } as const;
  const meetings = list('crmMeetings').filter((row) => inShop(row) && (Object.keys(about) as (keyof typeof about)[]).every((key) => !row[key] || about[key].has(String(row[key]))));
  const meetingIds = ids(meetings);
  await add('crmMeetings', meetings.map((row) => ({
    id: meetingIds.get(String(row.id)), shopId: to(shops, row.shopId), title: row.title, startsAt: day(row.startsAt), endsAt: day(row.endsAt), place: row.place ?? null, link: row.link ?? null, note: row.note ?? null, state: row.state, outcome: row.outcome ?? null, hostId: member(row.hostId), createdById: member(row.createdById),
    leadId: to(leads, row.leadId), dealId: to(deals, row.dealId), contactId: to(contacts, row.contactId), bookingPageId: to(pageIds, row.bookingPageId), sequence: Number(row.sequence ?? 0), remindedAt: day(row.remindedAt), createdAt: made(row),
  })));
  await add('crmMeetingPeople', list('crmMeetingPeople').filter((row) => meetingIds.has(String(row.meetingId)) && !row.removedAt && (member(row.userId) !== null || contacts.has(String(row.contactId)))).map((row) => ({ meetingId: to(meetingIds, row.meetingId), userId: member(row.userId), contactId: to(contacts, row.contactId), invite: row.invite === 'SENT' ? 'SENT' : 'NONE', createdAt: made(row) })));
  // Where somebody was is not in the file: it is removed after some days, and a file would keep it.
  await add('crmVisits', list('crmVisits').filter((row) => inShop(row) && member(row.userId) !== null && (leads.has(String(row.leadId)) || contacts.has(String(row.contactId)) || customers.has(String(row.customerId)))).map((row) => ({
    shopId: to(shops, row.shopId), userId: member(row.userId), onDay: day(row.onDay), position: Number(row.position ?? 0), purpose: row.purpose ?? '', leadId: to(leads, row.leadId), contactId: to(contacts, row.contactId), customerId: to(customers, row.customerId),
    checkedInAt: day(row.checkedInAt), checkedOutAt: day(row.checkedOutAt), outcome: row.outcome ?? null, createdById: member(row.createdById), createdAt: made(row),
  })));

  // ── targets, and the dashboards people made for themselves: only of who is a member here ──
  await add('crmTargets', list('crmTargets').filter((row) => inShop(row) && member(row.userId)).map((row) => ({ shopId: to(shops, row.shopId), userId: row.userId, month: day(row.month), wonValue: row.wonValue ?? null, dealsWon: row.dealsWon ?? null, newLeads: row.newLeads ?? null, calls: row.calls ?? null, callsADay: row.callsADay ?? null, setById: member(row.setById), createdAt: made(row) })));
  await add('crmDashboards', list('crmDashboards').filter((row) => member(row.userId)).map((row) => ({
    userId: row.userId, createdAt: made(row),
    boxes: ((row.boxes ?? []) as string[]).flatMap((box) => { const saved = /^saved:(.+)$/.exec(box)?.[1]; return !saved ? [box] : reports.has(saved) ? [`saved:${reports.get(saved)}`] : []; }),
  })));

  // ── what automations did ──────────────────────────────────────────────────
  const runs = list('crmAutomationRuns').filter((row) => leads.has(String(row.leadId)) && (row.recordType !== 'deal' || deals.has(String(row.recordId))));
  const runIds = ids(runs);
  const going = (state: unknown) => state === 'RUNNING' || state === 'WAITING' || state === 'APPROVAL';
  await add('crmAutomationRuns', runs.map((row) => ({
    id: runIds.get(String(row.id)), automationKey: row.automationKey, setupVersion: Number(row.setupVersion), recordType: row.recordType, recordId: row.recordType === 'deal' ? to(deals, row.recordId) : to(leads, row.leadId), leadId: to(leads, row.leadId), dealId: to(deals, row.dealId), sourceKey: row.sourceKey, chain: row.chain ?? [], at: row.at,
    state: going(row.state) ? 'STOPPED' : row.state, reason: going(row.state) ? CAME_BACK : (row.reason ?? null), seq: Number(row.seq ?? 0), attempts: Number(row.attempts ?? 0), createdAt: made(row),
  })));
  await add('crmAutomationSteps', list('crmAutomationSteps').filter((row) => runIds.has(String(row.runId))).map((row) => ({ runId: to(runIds, row.runId), seq: Number(row.seq), at: row.at, what: row.what, state: row.state, note: row.note ?? null, error: row.error ?? null, createdAt: made(row), finishedAt: day(row.finishedAt) })));
}

/** Of the numbers and emails in a file, those whose person had their data deleted after the file was made. */
export type ErasedValues = ReadonlySet<string>;

/** The file without these people and what hangs on them. What they left in a form, a chat or a campaign goes with them. */
export function withoutErased<T extends Partial<Record<CrmEntity, Row[]>>>(payload: T, erased: ErasedValues): T {
  if (erased.size === 0) return payload;
  const points = payload.crmContactPoints ?? [];
  const gone = new Set(points.filter((row) => erased.has(String(row.value))).map((row) => String(row.personId)));
  // Somebody who was merged into such a person is that person.
  for (let before = -1; before !== gone.size; ) {
    before = gone.size;
    for (const row of payload.crmPeople ?? []) if (row.mergedIntoId && gone.has(String(row.mergedIntoId))) gone.add(String(row.id));
  }
  const values = [...erased];
  return {
    ...payload,
    crmPeople: (payload.crmPeople ?? []).filter((row) => !gone.has(String(row.id))),
    crmContactPoints: points.filter((row) => !gone.has(String(row.personId))),
    crmConversations: (payload.crmConversations ?? []).filter((row) => !erased.has(String(row.address))),
    crmSubmissions: (payload.crmSubmissions ?? []).filter((row) => !gone.has(String(row.personId)) && !saysPoint(row.data, values)),
    crmCampaignRecipients: (payload.crmCampaignRecipients ?? []).filter((row) => !erased.has(String(row.address))),
  };
}

/** The marks of deleted people go along into the copy, so that nobody writes to them from there either. */
export async function copyErasures(from: Prisma.TransactionClient, companyId: string): Promise<{ salt: string; erasures: Row[]; points: Row[] } | null> {
  const salt = await from.companySetting.findUnique({ where: { companyId_key: { companyId, key: ERASURE_SALT } }, select: { value: true } });
  if (!salt) return null;
  const [erasures, points] = await Promise.all([from.crmErasure.findMany({ where: { companyId } }), from.crmErasedPoint.findMany({ where: { companyId } })]);
  return { salt: salt.value, erasures, points };
}

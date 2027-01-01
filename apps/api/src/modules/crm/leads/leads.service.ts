import { TO_VERIFY } from './lead-verify';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, CrmStatusKind, Prisma, type CrmLead } from '@prisma/client';
import { addDealEvent } from '../deals/deal-events';
import { OutboxService } from '../../../common/event-platform/outbox.service';
import { phoneKey } from '../../../common/matching/name-matching';
import type { RequestUser } from '../../../common/types/request-user';
import { DEFAULT_TIME_ZONE, calendarDateIn, startOfDayIn, toDateOnly } from '../../../common/utils/business-date';
import { isValidGstin } from '../../../common/utils/gstin';
import { holdSave, rememberSave, savedId, saveSlot } from '../../../common/utils/saves';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { companyTimeZone } from '../../../common/utils/tenant-today';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { teamOfLeader } from '../../crm-groups/teams';
import { assertCrmShop, crmScope, leadNotFound, managesShop, unassigned, visibleContacts, visibleLeads, visibleOrganisations, type CrmScope } from '../access/crm-access';
import { ContactPermissionService } from '../contact/contact-permission.service';
import { changePoints, digitsOf, findOrMakeContact, findOrMakePerson, lockPerson, organisationOf, personWith, pointsOf } from '../people/same-person';
import { FACT_STATUS, type CrmSetup } from '../setup/crm-setup.schema';
import { assertChecks } from '../setup/checks';
import { CrmSetupService } from '../setup/crm-setup.service';
import { cleanAnswers } from './answers';
import { calculated } from './calculated';
import { changesOf } from './changes';
import { assertRefs, refNames, refsOf } from './field-refs';
import { MOST_WORKED, columnOrder, inOrder, rangeEnd, rangedField, rangedValue, storedRange, within } from './lead-ranges';
import { Assigner, assignees, teamOf } from './lead-assignment';
import { openQuestions, statusOf } from './lead-status';
import { changedSince, emptied, keysOf, plannedByProgram, touches, undoOf, withoutUndo, type Undo } from './take-back';
import { assertShown, hiddenFor, shownAnswers, shownChanges, type Hidden } from '../access/hidden-fields';
import { scoreOf } from './temperature';
import { addEvent, answersOf, applyFact, judgeAgain, lockLead, qualifyIfReady, refreshFollowUp, setStatus } from './lead-store';
import type { CheckPersonDto, CreateLeadDto, LeadFilterDto, LeadListDto, MergePeopleDto, PermissionDto, SetStatusDto, ChangeLeadDto, LabelLeadDto } from './leads.dto';

export const LEAD_ROW = {
  contact: { select: { id: true, name: true, phone: true, email: true, city: true, customerId: true, organisation: { select: { id: true, name: true, gstin: true } } } },
  owner: { select: { id: true, name: true, email: true } },
  shop: { select: { id: true, shopName: true } },
} satisfies Prisma.CrmLeadInclude;
type LeadRow = Prisma.CrmLeadGetPayload<{ include: typeof LEAD_ROW }>;

export type Opened = { scope: CrmScope; setup: CrmSetup; hidden: Hidden };

const NO_COMPANY = 'Type the company name for this GSTIN';

const day = (date: Date | null) => date?.toISOString().slice(0, 10) ?? null;

/** What a range or a sort needs of a lead. */
const RANGED = { id: true, budget: true, neededBy: true, createdAt: true, answers: true } satisfies Prisma.CrmLeadSelect;

/** `hidden` is what the person asking may not see. */
export function leadJson(row: LeadRow, hidden: Hidden) {
  return {
    id: row.id,
    contactId: row.contactId,
    name: row.contact.name,
    phone: row.contact.phone,
    email: row.contact.email,
    city: row.contact.city,
    organisation: row.contact.organisation?.name ?? null,
    gstin: row.contact.organisation?.gstin ?? null,
    gstinWrong: Boolean(row.contact.organisation?.gstin) && !isValidGstin(row.contact.organisation?.gstin),
    customerId: row.customerId ?? row.contact.customerId,
    need: row.need,
    productGroup: row.productGroup,
    quantity: row.quantity,
    budget: hidden.has('budget') ? null : (row.budget?.toString() ?? null),
    neededBy: day(row.neededBy),
    answers: shownAnswers(row.answers as Record<string, unknown>, hidden),
    statusKey: row.statusKey,
    statusKind: row.statusKind,
    statusAt: row.statusAt,
    closedReason: row.closedReason,
    sourceKey: row.sourceKey,
    latestSourceKey: row.latestSourceKey,
    owner: row.owner && { id: row.owner.id, name: row.owner.name ?? row.owner.email },
    shop: row.shop && { id: row.shop.id, name: row.shop.shopName },
    enquiryAt: row.enquiryAt,
    nextFollowUpAt: row.nextFollowUpAt,
    convertedAt: row.convertedAt,
    createdAt: row.createdAt,
    temperature: row.temperature,
    points: row.points,
    addedPoints: row.addedPoints,
    marks: row.marks,
    labels: row.labels,
    verify: row.verify,
  };
}

export const MOST_LABELS = 20;
const OPEN: Prisma.EnumCrmStatusKindFilter = { notIn: [CrmStatusKind.CLOSED, CrmStatusKind.CONVERTED] };

@Injectable()
export class LeadsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly setups: CrmSetupService,
    private readonly permissions: ContactPermissionService,
    private readonly outbox: OutboxService,
    private readonly audit: AuditService,
  ) {}

  /** The person's scope, the live setup and what is hidden from them: the start of every CRM request. */
  async open(user: RequestUser): Promise<Opened> {
    const companyId = requireCompanyId(user);
    const [{ document }, team] = await Promise.all([this.setups.live(companyId), teamOfLeader(this.prisma, companyId, user.id)]);
    return { scope: crmScope(user, document, team), setup: document, hidden: hiddenFor(document, user) };
  }

  /** The lead, when this person may see it. */
  async visible(user: RequestUser, id: string) {
    return this.visibleIn(await this.open(user), id);
  }

  private async visibleIn({ scope, setup, hidden }: Opened, id: string) {
    const row = await this.prisma.crmLead.findFirst({ where: { AND: [visibleLeads(scope), { id }] }, include: LEAD_ROW });
    if (!row) throw leadNotFound();
    return { scope, setup, row, hidden };
  }

  /** The lead, kept from others until the transaction ends, when this person may still see it. */
  async lockVisible(tx: Prisma.TransactionClient, scope: CrmScope, id: string): Promise<CrmLead> {
    await lockLead(tx, id);
    const lead = await tx.crmLead.findFirst({ where: { AND: [visibleLeads(scope), { id }] } });
    if (!lead) throw leadNotFound();
    return lead;
  }

  // ── lists ─────────────────────────────────────────────────────────────────

  async where(user: RequestUser, filter: LeadFilterDto): Promise<{ where: Prisma.CrmLeadWhereInput; scope: CrmScope; setup: CrmSetup; hidden: Hidden }> {
    const { scope, setup, hidden } = await this.open(user);
    const timeZone = (await companyTimeZone(this.prisma, scope.companyId)) ?? DEFAULT_TIME_ZONE;
    const today = toDateOnly(calendarDateIn(new Date(), timeZone));
    const start = startOfDayIn(day(today)!, timeZone);
    const end = startOfDayIn(day(new Date(today.getTime() + 86_400_000))!, timeZone);
    const and: Prisma.CrmLeadWhereInput[] = [visibleLeads(scope)];
    if (filter.view === 'mine') and.push({ ownerId: scope.userId });
    if (filter.view === 'unassigned') and.push(unassigned(scope.companyId));
    if (filter.view === 'today') and.push({ nextFollowUpAt: { gte: start, lt: end } });
    if (filter.view === 'overdue') and.push({ nextFollowUpAt: { lt: start } });
    if (filter.status) and.push({ statusKey: filter.status });
    else if (!filter.closed) and.push({ statusKind: OPEN });
    if (filter.source) and.push({ sourceKey: filter.source });
    if (filter.temperature) and.push({ temperature: filter.temperature });
    if (filter.verify) and.push({ verify: { in: [...TO_VERIFY] } });
    if (filter.ownerId) and.push({ ownerId: filter.ownerId });
    if (filter.shopId) and.push({ shopId: filter.shopId.toLowerCase() === 'none' ? null : filter.shopId });
    if (filter.q) {
      const has = { contains: filter.q, mode: 'insensitive' as const };
      const number = phoneKey(filter.q);
      // Only what this shop wrote down itself: searching all numbers of the person would tell what another shop knows.
      const contact: Prisma.CrmContactWhereInput[] = [{ name: has }, { email: has }, { phone: has }, { organisation: { name: has } }, ...(number.length >= 5 ? [{ phoneDigits: { contains: number } }] : [])];
      and.push({ OR: [{ need: has }, { contact: { OR: contact } }] });
    }
    if (filter.by) {
      const field = rangedField(setup, hidden, filter.by);
      const [min, max] = [rangeEnd(field, filter.min), rangeEnd(field, filter.max)];
      if (min !== undefined || max !== undefined) {
        if (!field.worked) and.push(storedRange(field, min, max, timeZone));
        else {
          const rows = await this.workedOut({ AND: [...and] });
          and.push({ id: { in: rows.filter((row) => within(rangedValue(setup, row, field, timeZone, hidden), min, max)).map((row) => row.id) } });
        }
      }
    }
    return { where: { AND: and }, scope, setup, hidden };
  }

  /** What a worked-out value is compared over: all the leads that fit, if they are not too many to read. */
  private async workedOut(where: Prisma.CrmLeadWhereInput) {
    const rows = await this.prisma.crmLead.findMany({ where, select: RANGED, take: MOST_WORKED + 1 });
    if (rows.length > MOST_WORKED) throw new BadRequestException('Too many leads for this. Narrow the list first, for example by status.');
    return rows;
  }

  /**
   * The asked order of the leads that fit. A lead's own figures and days are ordered by the database; a company's field
   * is not a column, so those leads are ordered here and given as ids. Null when the usual order is asked for.
   */
  async sorted(companyId: string, where: Prisma.CrmLeadWhereInput, setup: CrmSetup, hidden: Hidden, filter: LeadFilterDto): Promise<{ orderBy: Prisma.CrmLeadOrderByWithRelationInput[] } | { ids: string[] } | null> {
    if (!filter.sort) return null;
    const field = rangedField(setup, hidden, filter.sort);
    const order = filter.order ?? 'desc';
    const orderBy = columnOrder(field, order);
    if (orderBy) return { orderBy };
    const timeZone = (await companyTimeZone(this.prisma, companyId)) ?? DEFAULT_TIME_ZONE;
    const rows = await this.workedOut(where);
    return { ids: inOrder(rows.map((row) => ({ id: row.id, createdAt: row.createdAt, value: rangedValue(setup, row, field, timeZone, hidden) })), order).map((row) => row.id) };
  }

  async list(user: RequestUser, query: LeadListDto) {
    const { where, scope, setup, hidden } = await this.where(user, query);
    const [page, limit] = [query.page ?? 1, query.limit ?? 25];
    const asked = await this.sorted(scope.companyId, where, setup, hidden, query);
    if (asked && 'ids' in asked) {
      const wanted = asked.ids.slice((page - 1) * limit, page * limit);
      const found = new Map((await this.prisma.crmLead.findMany({ where: { AND: [where, { id: { in: wanted } }] }, include: LEAD_ROW })).map((row) => [row.id, row]));
      return { items: wanted.flatMap((id) => (found.has(id) ? [leadJson(found.get(id)!, hidden)] : [])), total: asked.ids.length, page, limit };
    }
    const orderBy: Prisma.CrmLeadOrderByWithRelationInput[] = asked?.orderBy ?? (query.view === 'today' || query.view === 'overdue' ? [{ nextFollowUpAt: 'asc' }, { id: 'asc' }] : [{ createdAt: 'desc' }, { id: 'desc' }]);
    const [rows, total] = await Promise.all([this.prisma.crmLead.findMany({ where, include: LEAD_ROW, orderBy, skip: (page - 1) * limit, take: limit }), this.prisma.crmLead.count({ where })]);
    return { items: rows.map((row) => leadJson(row, hidden)), total, page, limit };
  }

  /** The open leads by status: the newest 50 of each, with how many there are. */
  async board(user: RequestUser, filter: LeadFilterDto) {
    const { where, setup, hidden } = await this.where(user, { ...filter, status: undefined, closed: false });
    const columns = setup.statuses.filter((one) => one.kind !== CrmStatusKind.CLOSED && one.kind !== CrmStatusKind.CONVERTED);
    const counts = new Map((await this.prisma.crmLead.groupBy({ by: ['statusKey'], where, _count: { _all: true } })).map((row) => [row.statusKey, row._count._all]));
    // A status that was switched off stays a column while leads have it.
    return Promise.all(
      columns
        .filter((one) => one.active || counts.has(one.key))
        .map(async (one) => ({ ...one, total: counts.get(one.key) ?? 0, items: (await this.prisma.crmLead.findMany({ where: { AND: [where, { statusKey: one.key }] }, include: LEAD_ROW, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 50 })).map((row) => leadJson(row, hidden)) })),
    );
  }

  async summary(user: RequestUser) {
    const count = async (filter: LeadFilterDto, more: Prisma.CrmLeadWhereInput = {}) => this.prisma.crmLead.count({ where: { AND: [(await this.where(user, filter)).where, more] } });
    const [open, today, overdue, qualified, newThisWeek] = await Promise.all([
      count({}),
      count({ view: 'today' }),
      count({ view: 'overdue' }),
      count({}, { statusKind: CrmStatusKind.QUALIFIED }),
      count({ closed: true }, { createdAt: { gte: new Date(Date.now() - 7 * 86_400_000) } }),
    ]);
    return { open, today, overdue, qualified, newThisWeek };
  }

  // ── one lead ──────────────────────────────────────────────────────────────

  async get(user: RequestUser, id: string) {
    const { scope, setup, row, hidden } = await this.visible(user, id);
    const [events, activities, permissions, others, knownElsewhere, judgement] = await Promise.all([
      this.prisma.crmLeadEvent.findMany({ where: { leadId: id }, orderBy: { createdAt: 'desc' }, take: 200, include: { actor: { select: { name: true, email: true } } } }),
      this.prisma.crmActivity.findMany({ where: { leadId: id }, orderBy: { createdAt: 'desc' }, take: 200, include: { createdBy: { select: { name: true, email: true } } } }),
      this.permissions.forLead(row),
      this.prisma.crmLead.findMany({ where: { AND: [visibleLeads(scope), { personId: row.personId, shopId: row.shopId, id: { not: id } }] }, orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, need: true, statusKey: true, createdAt: true } }),
      this.knownElsewhere(scope, row.personId, row.shopId),
      this.prisma.crmLeadScore.findFirst({ where: { leadId: id }, orderBy: { createdAt: 'desc' }, select: { reason: true, nextStep: true, facts: true, signals: true, model: true, createdAt: true } }),
    ]);
    const by = (person: { name: string | null; email: string } | null) => person && (person.name ?? person.email);
    // Something else taken back is no status.
    const lastStatus = events.find((one) => one.type === 'STATUS' || (one.type === 'UNDO' && one.toStatusKey));
    return {
      ...leadJson(row, hidden),
      answers: { ...leadJson(row, hidden).answers, ...calculated(setup, row, hidden) },
      refs: await refsOf(this.prisma, setup, scope.companyId, leadJson(row, hidden).answers),
      // The AI's words may repeat what is hidden.
      judgement: judgement && hidden.size > 0 ? { ...judgement, reason: '', nextStep: null, facts: { ...(judgement.facts as object), ...(hidden.has('budget') ? { budget: null } : {}) } } : judgement,
      questions: openQuestions(setup, answersOf(row)).filter((one) => !hidden.has(one.key)),
      permissions,
      knownElsewhere,
      otherLeads: others,
      manages: managesShop(scope, row.shopId),
      undo: lastStatus?.type === 'STATUS' && lastStatus.rule && lastStatus.toStatusKey === row.statusKey && row.statusKind !== CrmStatusKind.CONVERTED ? { statusKey: lastStatus.fromStatusKey, rule: lastStatus.rule } : null,
      steps: Object.fromEntries([...events].reverse().filter((one) => one.toStatusKey && !one.undoneAt).map((one) => [one.toStatusKey, one.createdAt])),
      timeline: [
        ...events.map((one) => ({ kind: 'EVENT' as const, id: one.id, type: one.type, at: one.createdAt, by: by(one.actor), fromStatusKey: one.fromStatusKey, toStatusKey: one.toStatusKey, rule: one.rule, undone: one.undoneAt !== null, data: shownChanges(withoutUndo(one.data), hidden), canUndo: undoOf(one) !== undefined && !touches(undoOf(one)!, hidden) })),
        ...activities.map((one) => ({ kind: 'ACTIVITY' as const, id: one.id, type: one.type, at: (one.type === 'CALL' && one.doneAt) || one.createdAt, by: by(one.createdBy), outcome: one.outcome, body: one.body, dueAt: one.dueAt, doneAt: one.doneAt, canUndo: plannedByProgram(one) })),
      ].sort((a, b) => b.at.getTime() - a.at.getTime()),
    };
  }

  /** Only yes or no: which shop, who and what stays there. */
  async knownElsewhere(scope: CrmScope, personId: string, shopId: string | null): Promise<boolean> {
    return (await this.prisma.crmContact.count({ where: { companyId: scope.companyId, personId, AND: [shopId ? { OR: [{ shopId: null }, { shopId: { not: shopId } }] } : { shopId: { not: null } }, ...(scope.company ? [] : [{ OR: [{ shopId: null }, { shopId: { notIn: scope.shopIds } }] }])] } })) > 0;
  }

  /** What the Add lead form says while the number is typed. */
  async check(user: RequestUser, { phone, email, shopId }: CheckPersonDto) {
    const { scope, hidden } = await this.open(user);
    const shop = shopId ?? (scope.shopIds.length === 1 ? scope.shopIds[0] : null);
    if (shop) assertCrmShop(scope, shop);
    const nothing = { valid: false, leads: [], colleague: false, knownElsewhere: false };
    const points = pointsOf({ phone, email });
    if (points.length === 0) return nothing;
    const personId = await personWith(this.prisma, scope.companyId, points);
    if (!personId) return { ...nothing, valid: true };
    const mine: Prisma.CrmLeadWhereInput = { personId, shopId: shop, deletedAt: null, statusKind: OPEN };
    const [leads, all, knownElsewhere] = await Promise.all([
      this.prisma.crmLead.findMany({ where: { AND: [visibleLeads(scope), mine] }, include: LEAD_ROW, orderBy: { createdAt: 'desc' }, take: 5 }),
      this.prisma.crmLead.count({ where: { companyId: scope.companyId, ...mine } }),
      this.knownElsewhere(scope, personId, shop),
    ]);
    return { valid: true, leads: leads.map((row) => leadJson(row, hidden)), colleague: all > leads.length, knownElsewhere };
  }

  /** With a key, a send again gives back the lead the first one made, whatever was changed in the setup since. */
  async create(user: RequestUser, dto: CreateLeadDto, key?: string) {
    const slot = saveSlot('crm-lead', user, key);
    const made = await savedId(this.prisma, slot);
    if (made) return this.getIfStillSeen(user, made);
    const { scope, setup, hidden } = await this.open(user);
    assertShown(hidden, [...(dto.budget === undefined ? [] : ['budget']), ...Object.keys(dto.answers ?? {})]);
    const shopId = dto.shopId === undefined ? (scope.shopIds.length === 1 ? scope.shopIds[0] : (user.shopId ?? null)) : dto.shopId;
    if (shopId) assertCrmShop(scope, shopId);
    else if (!scope.company) throw new BadRequestException('Choose a shop');
    const source = setup.sources.find((one) => one.key === dto.sourceKey && one.active);
    if (!source) throw new BadRequestException('Choose where the lead came from');
    const answers = cleanAnswers(setup, dto.answers ?? {});
    assertChecks(setup, 'lead', { ...answers, budget: dto.budget, quantity: dto.quantity, product_group: dto.productGroup, needed_by: dto.neededBy }, hidden);
    if (dto.gstin && !dto.organisation) throw new BadRequestException(NO_COMPANY);
    await assertRefs(this.prisma, setup, { companyId: scope.companyId, shopId, id: null }, answers);
    const owner = await this.ownerOnCreate(scope, setup, shopId, dto);
    const now = new Date();

    const id = await this.prisma.$transaction(async (tx) => {
      const held = await holdSave(tx, slot);
      if (held) return held;
      const known = dto.contactId ? await this.contactIn(tx, scope, dto.contactId, shopId) : null;
      const personId = known?.personId ?? (await findOrMakePerson(tx, scope.companyId, pointsOf(dto)));
      if (!known) await lockPerson(tx, personId);
      const contact = known ?? await findOrMakeContact(tx, { companyId: scope.companyId, shopId, personId, ownerId: owner?.userId ?? null, shared: setup.shopSeesAll }, dto);
      // The same person's form sent twice (a double click, a repeat after a lost answer) makes one lead.
      const need = dto.need ?? '';
      const twin = await tx.crmLead.findFirst({ where: { contactId: contact.id, deletedAt: null, createdById: user.id, need, createdAt: { gte: new Date(now.getTime() - 60_000) } }, select: { id: true } });
      if (twin) {
        await rememberSave(tx, slot, twin.id);
        return twin.id;
      }
      const previous = await tx.crmLead.findFirst({ where: { contactId: contact.id, deletedAt: null, statusKind: { in: [CrmStatusKind.CLOSED, CrmStatusKind.CONVERTED] } }, orderBy: { createdAt: 'desc' }, select: { id: true } });
      const first = statusOf(setup, FACT_STATUS.created)!;
      const lead = await tx.crmLead.create({
        data: {
          companyId: scope.companyId, shopId, personId, contactId: contact.id, customerId: contact.customerId, need, answers: answers as Prisma.InputJsonValue,
          productGroup: dto.productGroup ?? null, quantity: dto.quantity ?? null, budget: dto.budget ?? null, neededBy: dto.neededBy ? new Date(dto.neededBy) : null,
          statusKey: first.key, statusKind: first.kind, sourceKey: source.key, latestSourceKey: source.key, enquiryAt: now, previousLeadId: previous?.id ?? null, createdById: user.id,
        },
      });
      await addEvent(tx, lead, 'CREATED', user.id, { toStatusKey: first.key, data: { source: source.name, need: need.slice(0, 200) } });
      await this.permissions.record(tx, { companyId: scope.companyId, shopId, personId, actorId: user.id }, dto.agreed ?? [], { given: true, basis: 'PERMISSION', text: 'Agreed when the lead was added', source: source.name });
      if (dto.followUpAt) {
        await tx.crmActivity.create({ data: { companyId: scope.companyId, leadId: lead.id, type: 'FOLLOW_UP', dueAt: new Date(dto.followUpAt), createdById: user.id } });
        await refreshFollowUp(tx, lead.id);
      }
      if (owner) await this.giveIn(tx, setup, lead, owner.userId, user.id, owner.rule);
      await rememberSave(tx, slot, lead.id);
      return lead.id;
    });
    return this.getIfStillSeen(user, id);
  }

  /** A person this one may see, of the shop the lead goes to, kept from a merge until the lead is there. */
  private async contactIn(tx: Prisma.TransactionClient, scope: CrmScope, id: string, shopId: string | null) {
    const where = { AND: [visibleContacts(scope), { id, shopId }] };
    const found = await tx.crmContact.findFirst({ where, select: { personId: true } });
    if (found) await lockPerson(tx, found.personId);
    const contact = found && (await tx.crmContact.findFirst({ where }));
    if (!contact) throw new NotFoundException('Person not found');
    return contact;
  }

  /** A lead that was just given to somebody else may no longer be this person's to see. */
  async getIfStillSeen(user: RequestUser, id: string) {
    const { scope } = await this.open(user);
    const seen = await this.prisma.crmLead.count({ where: { AND: [visibleLeads(scope), { id }] } });
    return seen > 0 ? this.get(user, id) : { id, givenAway: true };
  }

  private async ownerOnCreate(scope: CrmScope, setup: CrmSetup, shopId: string | null, dto: CreateLeadDto): Promise<{ userId: string; rule?: string } | null> {
    if (dto.owner === 'me') return shopId ? { userId: scope.userId } : null;
    if (dto.owner && dto.owner !== 'rule') {
      await this.assertAssignable(scope, shopId, dto.owner);
      return { userId: dto.owner };
    }
    return new Assigner(this.prisma, scope.companyId, setup).ownerFor({ shopId, city: dto.city, productGroup: dto.productGroup, sourceKey: dto.sourceKey });
  }

  async assertAssignable(scope: CrmScope, shopId: string | null, userId: string): Promise<void> {
    if (!shopId) throw new BadRequestException('Give the lead to a shop first');
    if (userId !== scope.userId && !managesShop(scope, shopId)) throw new ForbiddenException('Only a manager gives leads to others');
    if (!(await assignees(this.prisma, scope.companyId, shopId)).some((one) => one.id === userId)) throw new BadRequestException('This person cannot work leads of this shop');
  }

  /** Writes the owner, the event, the status and the notice, in the caller's transaction. */
  async giveIn(tx: Prisma.TransactionClient, setup: CrmSetup, lead: CrmLead, ownerId: string | null, actorId: string | null, rule?: string, quiet = false, takingBack = false): Promise<CrmLead> {
    const owner = ownerId ? await tx.user.findUnique({ where: { id: ownerId }, select: { name: true, email: true } }) : null;
    let now = await tx.crmLead.update({ where: { id: lead.id }, data: { ownerId, teamId: await teamOf(tx, lead.companyId, ownerId) } });
    const to = owner ? (owner.name ?? owner.email) : null;
    const before = lead.ownerId && lead.ownerId !== ownerId ? await tx.user.findUnique({ where: { id: lead.ownerId }, select: { name: true, email: true } }) : null;
    // Taken back is told as that, so that no automation hears of somebody being given a lead.
    const byProgram = (actorId === null || rule !== undefined) && lead.ownerId !== ownerId;
    if (takingBack) await addEvent(tx, lead, 'UNDO', actorId, { data: { what: 'owner', to } });
    else await addEvent(tx, lead, 'OWNER', actorId, { rule, data: { to, ...(before ? { from: before.name ?? before.email } : {}), ...(byProgram ? { undo: { ownerFrom: lead.ownerId, ownerTo: ownerId } } : {}) } });
    // Open deals that went with the lead go on with it.
    for (const deal of await tx.crmDeal.findMany({ where: { leadId: lead.id, stageKind: 'OPEN', OR: [{ ownerId: lead.ownerId }, { ownerId: null }] } })) {
      if (deal.ownerId === ownerId) continue;
      const given = await tx.crmDeal.update({ where: { id: deal.id }, data: { ownerId } });
      await addDealEvent(tx, setup, given, 'CHANGED', actorId, { data: { owner: owner ? (owner.name ?? owner.email) : null } });
    }
    // The chat of the lead goes with it.
    await tx.crmPeriod.updateMany({ where: { leadId: lead.id, endedAt: null }, data: { ownerId } });
    if (ownerId && !takingBack) now = await applyFact(tx, setup, now, 'given', actorId);
    if (ownerId && ownerId !== actorId && !quiet) await this.tellOwner(tx, lead.companyId, ownerId, 1, lead.id, lead.contactId);
    return now;
  }

  async tellOwner(tx: Prisma.TransactionClient, companyId: string, ownerId: string, count: number, leadId: string, contactId?: string): Promise<void> {
    const contact = contactId ? await tx.crmContact.findUnique({ where: { id: contactId }, select: { name: true } }) : null;
    await this.outbox.emit(tx, { eventType: 'crm.leads-assigned', eventVersion: 1, aggregateType: 'crm_lead', aggregateId: leadId, companyId, payload: { userId: ownerId, count, ...(count === 1 ? { leadId, leadName: contact?.name ?? 'A lead' } : {}) } });
  }

  async update(user: RequestUser, id: string, dto: ChangeLeadDto) {
    const { scope, setup, row, hidden } = await this.visible(user, id);
    assertShown(hidden, [...(dto.budget === undefined ? [] : ['budget']), ...Object.keys(dto.answers ?? {})]);
    if (dto.name === null || dto.name === '') throw new BadRequestException('Type a name');
    const answers = dto.answers ? cleanAnswers(setup, dto.answers) : undefined;
    if (answers) await assertRefs(this.prisma, setup, { companyId: scope.companyId, shopId: row.shopId, id }, answers);
    const names = answers ? await refNames(this.prisma, setup, scope.companyId, [row.answers as Record<string, unknown>, answers]) : undefined;
    const { name, phone, email, organisation, city, gstin, ...own } = dto;
    await this.prisma.$transaction(async (tx) => {
      await lockPerson(tx, row.personId);
      const lead = await this.lockVisible(tx, scope, id);
      const data: Prisma.CrmLeadUncheckedUpdateInput = {};
      for (const field of ['need', 'productGroup', 'quantity', 'budget'] as const) if (own[field] !== undefined) data[field] = (own[field] ?? (field === 'need' ? '' : null)) as never;
      if (own.neededBy !== undefined) data.neededBy = own.neededBy ? new Date(own.neededBy) : null;
      if (answers) data.answers = { ...(lead.answers as object), ...answers } as Prisma.InputJsonValue;
      if (phone !== undefined || email !== undefined) await changePoints(tx, scope.companyId, { ...row.contact, personId: row.personId }, { phone, email });
      const contact: Prisma.CrmContactUncheckedUpdateInput = {};
      if (name !== undefined) contact.name = name;
      if (phone !== undefined) Object.assign(contact, { phone, phoneDigits: digitsOf(phone) });
      if (email !== undefined) contact.email = email?.toLowerCase() ?? null;
      if (city !== undefined) contact.city = city;
      if (organisation !== undefined) contact.organisationId = await organisationOf(tx, scope.companyId, lead.shopId, { organisation, city: city ?? row.contact.city });
      if (Object.keys(contact).length > 0) await tx.crmContact.update({ where: { id: lead.contactId }, data: contact });
      // Typed on purpose, so it replaces what the company had: `organisationOf` only fills an empty one.
      if (gstin !== undefined) {
        const of = contact.organisationId !== undefined ? (contact.organisationId as string | null) : (row.contact.organisation?.id ?? null);
        if (of) await tx.crmOrganisation.update({ where: { id: of }, data: { gstin } });
        else if (gstin) throw new BadRequestException(NO_COMPANY);
        await judgeAgain(tx, setup, id);
      }
      const changed = await tx.crmLead.update({ where: { id }, data });
      assertChecks(setup, 'lead', { ...(changed.answers as object), budget: changed.budget, quantity: changed.quantity, product_group: changed.productGroup, needed_by: changed.neededBy }, hidden);
      const fields = [...Object.keys(own).filter((key) => key !== 'answers' && dto[key as keyof ChangeLeadDto] !== undefined), ...Object.keys(answers ?? {}), ...Object.keys(contact).filter((key) => key !== 'phoneDigits')
        .map((key) => (key === 'organisationId' ? 'organisation' : key)), ...(gstin !== undefined ? ['gstin'] : [])];
      const was = { ...(lead.answers as object), need: lead.need, productGroup: lead.productGroup, quantity: lead.quantity, budget: lead.budget, neededBy: lead.neededBy, name: row.contact.name, phone: row.contact.phone, email: row.contact.email, city: row.contact.city, organisation: row.contact.organisation?.name, gstin: row.contact.organisation?.gstin };
      const now = { ...own, ...answers, answers: undefined, name, phone, email: email?.toLowerCase() ?? email, organisation, city, gstin };
      const changes = changesOf(was, Object.fromEntries(Object.entries(now).filter(([, value]) => value !== undefined)), names);
      if (fields.length > 0) await addEvent(tx, lead, 'CHANGED', user.id, { data: { fields: fields.join(', '), changes } });
      await qualifyIfReady(tx, setup, changed, user.id);
    });
    return this.get(user, id);
  }

  /** Give a lead away, take a free one, or put it back. */
  async give(user: RequestUser, id: string, ownerId: string | null) {
    await this.giveOne(await this.open(user), id, ownerId);
    return this.getIfStillSeen(user, id);
  }

  /** True when the lead changed hands. `quiet` for one of many: the new owner is told of them together. */
  async giveOne(opened: Opened, id: string, ownerId: string | null, quiet = false): Promise<boolean> {
    const { scope, setup, row } = await this.visibleIn(opened, id);
    const colleagues = row.ownerId !== null && row.ownerId !== scope.userId && (await this.prisma.companyMembership.count({ where: { companyId: scope.companyId, userId: row.ownerId, status: 'ACTIVE' } })) > 0;
    if (colleagues && !managesShop(scope, row.shopId)) throw new ForbiddenException('Only a manager takes a lead away');
    if (ownerId) await this.assertAssignable(scope, row.shopId, ownerId);
    return this.prisma.$transaction(async (tx) => {
      const lead = await lockLead(tx, id);
      if (!lead) throw leadNotFound();
      if (lead.ownerId === ownerId) return false;
      // Two people took or gave the lead at once: the first one counts.
      if (lead.ownerId !== row.ownerId) throw new ConflictException({ code: 'ALREADY_TAKEN', message: 'A colleague took this lead just now' });
      await this.giveIn(tx, setup, lead, ownerId, scope.userId, undefined, quiet);
      return true;
    });
  }

  /** A lead from the company list gets its shop. A lead that has one stays there: its history belongs to that shop. */
  async giveShop(user: RequestUser, id: string, shopId: string) {
    const { scope, setup, row } = await this.visible(user, id);
    assertCrmShop(scope, shopId);
    await this.prisma.$transaction(async (tx) => {
      await lockPerson(tx, row.personId);
      const lead = await this.lockVisible(tx, scope, id);
      if (lead.shopId) throw new BadRequestException('This lead already belongs to a shop');
      const from = await tx.crmContact.findUniqueOrThrow({ where: { id: lead.contactId }, include: { organisation: true } });
      const owner = await new Assigner(tx, scope.companyId, setup).ownerFor({ shopId, city: from.city, productGroup: lead.productGroup, sourceKey: lead.sourceKey });
      const contact = await findOrMakeContact(tx, { companyId: scope.companyId, shopId, personId: lead.personId, ownerId: owner?.userId ?? null, shared: setup.shopSeesAll }, { name: from.name, phone: from.phone, email: from.email, city: from.city, organisation: from.organisation?.name, gstin: from.organisation?.gstin });
      const moved = await tx.crmLead.update({ where: { id }, data: { shopId, contactId: contact.id, customerId: contact.customerId } });
      // A chat that waited in the company list comes to the shop with its lead.
      await tx.crmPeriod.updateMany({ where: { leadId: id, shopId: null, endedAt: null }, data: { shopId, contactId: contact.id } });
      if ((await tx.crmLead.count({ where: { contactId: from.id } })) === 0 && (await tx.crmPeriod.count({ where: { contactId: from.id } })) === 0) await tx.crmContact.delete({ where: { id: from.id } });
      const shop = await tx.shop.findUniqueOrThrow({ where: { id: shopId }, select: { shopName: true } });
      await addEvent(tx, lead, 'SHOP', user.id, { data: { to: shop.shopName } });
      if (owner) await this.giveIn(tx, setup, moved, owner.userId, user.id, owner.rule);
    });
    return this.get(user, id);
  }

  async setStatusByPerson(user: RequestUser, id: string, dto: SetStatusDto) {
    await this.setStatusOne(await this.open(user), id, dto);
    return this.get(user, id);
  }

  async setStatusOne(opened: Opened, id: string, { statusKey, reason }: SetStatusDto): Promise<void> {
    const { scope, setup } = await this.visibleIn(opened, id);
    const status = statusOf(setup, statusKey);
    if (!status?.active) throw new BadRequestException('This status does not exist');
    if (status.kind === CrmStatusKind.CONVERTED) throw new BadRequestException('A lead is converted by making it a customer');
    if (status.kind === CrmStatusKind.CLOSED && !reason) throw new BadRequestException('Say why the lead is closed');
    await this.prisma.$transaction(async (tx) => {
      const lead = await this.lockVisible(tx, scope, id);
      if (lead.statusKind === CrmStatusKind.CONVERTED) throw new BadRequestException('This lead is a customer already');
      if (lead.statusKey === statusKey) return;
      await setStatus(tx, setup, lead, statusKey, { actorId: scope.userId, reason: status.kind === CrmStatusKind.CLOSED ? reason : undefined });
    });
  }

  /** Puts a label on a lead by hand, or takes it off. */
  async label(user: RequestUser, id: string, dto: LabelLeadDto) {
    await this.labelOne(await this.open(user), id, dto);
    return this.get(user, id);
  }

  async labelOne({ scope }: Opened, id: string, { label, off }: LabelLeadDto): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const lead = await this.lockVisible(tx, scope, id);
      if (lead.labels.includes(label) !== (off === true)) return;
      if (!off && lead.labels.length >= MOST_LABELS) throw new BadRequestException(`A lead has at most ${MOST_LABELS} labels`);
      await tx.crmLead.update({ where: { id }, data: { labels: off ? lead.labels.filter((one) => one !== label) : [...lead.labels, label] } });
      await addEvent(tx, lead, 'CHANGED', scope.userId, { data: { fields: 'labels', ...(off ? { unlabel: label } : { label }) } });
    });
  }

  /** Takes back the last change the program made by itself. */
  async undo(user: RequestUser, id: string) {
    const { scope, setup } = await this.visible(user, id);
    await this.prisma.$transaction(async (tx) => {
      const lead = await this.lockVisible(tx, scope, id);
      const last = await tx.crmLeadEvent.findFirst({ where: { leadId: id, OR: [{ type: 'STATUS' }, { type: 'UNDO', toStatusKey: { not: null } }] }, orderBy: { createdAt: 'desc' } });
      if (last?.type !== 'STATUS' || !last.rule || last.toStatusKey !== lead.statusKey || lead.statusKind === CrmStatusKind.CONVERTED) throw new ConflictException({ code: 'NOTHING_TO_UNDO', message: 'There is nothing to take back' });
      await tx.crmLeadEvent.update({ where: { id: last.id }, data: { undoneAt: new Date() } });
      await setStatus(tx, setup, lead, last.fromStatusKey!, { actorId: user.id, type: 'UNDO' });
    });
    return this.get(user, id);
  }

  /** Takes back one change the program made by itself, while the lead still holds what it wrote. */
  async takeBack(user: RequestUser, id: string, eventId: string) {
    const { scope, setup, hidden } = await this.visible(user, id);
    await this.prisma.$transaction(async (tx) => {
      const lead = await this.lockVisible(tx, scope, id);
      const line = await tx.crmLeadEvent.findFirst({ where: { id: eventId, leadId: id } });
      // A follow-up an automation planned has no line of its own: it is taken away again.
      const planned = line ? null : await tx.crmActivity.findFirst({ where: { id: eventId, leadId: id } });
      if (planned?.changedAt) throw changedSince();
      if (planned && plannedByProgram(planned)) {
        await tx.crmActivity.delete({ where: { id: eventId } });
        await refreshFollowUp(tx, id);
        await addEvent(tx, lead, 'UNDO', scope.userId, { data: { what: 'task' } });
        return;
      }
      const undo = line ? undoOf(line) : undefined;
      if (!line || !undo) throw new ConflictException({ code: 'NOTHING_TO_UNDO', message: 'There is nothing to take back' });
      if ('filled' in undo) assertShown(hidden, keysOf(undo.filled));
      await tx.crmLeadEvent.update({ where: { id: eventId }, data: { undoneAt: new Date() } });
      await this.restore(tx, scope, setup, lead, undo);
    });
    return this.getIfStillSeen(user, id);
  }

  private async restore(tx: Prisma.TransactionClient, scope: CrmScope, setup: CrmSetup, lead: CrmLead, undo: Undo): Promise<void> {
    const takenBack = (what: string) => addEvent(tx, lead, 'UNDO', scope.userId, { data: { what } });
    if ('ownerTo' in undo) {
      if (lead.ownerId !== undo.ownerTo) throw changedSince();
      if (lead.ownerId && lead.ownerId !== scope.userId && !managesShop(scope, lead.shopId)) throw new ForbiddenException('Only a manager takes a lead away');
      if (undo.ownerFrom) await this.assertAssignable(scope, lead.shopId, undo.ownerFrom);
      await this.giveIn(tx, setup, lead, undo.ownerFrom, scope.userId, undefined, true, true);
      return;
    }
    if ('label' in undo) {
      if (!lead.labels.includes(undo.label)) throw changedSince();
      await tx.crmLead.update({ where: { id: lead.id }, data: { labels: lead.labels.filter((one) => one !== undo.label) } });
      await takenBack('label');
      return;
    }
    if ('points' in undo) {
      const addedPoints = lead.addedPoints - undo.points;
      const judged = await tx.crmLeadScore.findFirst({ where: { leadId: lead.id }, orderBy: { createdAt: 'desc' }, select: { points: true } });
      await tx.crmLead.update({ where: { id: lead.id }, data: { addedPoints, ...scoreOf(judged?.points ?? null, addedPoints, setup.scoring) } });
      await takenBack('points');
      return;
    }
    await tx.crmLead.update({ where: { id: lead.id }, data: emptied(lead, undo.filled) });
    await takenBack('answers');
  }

  async setPermission(user: RequestUser, id: string, dto: PermissionDto) {
    const { scope, row } = await this.visible(user, id);
    await this.permissions.record(this.prisma, { companyId: scope.companyId, shopId: row.shopId, personId: row.personId, actorId: user.id }, dto.agreed, {
      given: dto.given, basis: 'PERMISSION', text: dto.given ? 'Agreed, as recorded by staff' : 'Wants no more contact, as recorded by staff', source: 'Lead page', proof: dto.proof ?? null, validUntil: dto.validUntil ? new Date(dto.validUntil) : null,
    });
    return this.permissions.forLead(row);
  }

  /** Who can be given leads in the shops this person works in. */
  async assignees(user: RequestUser, shopId: string) {
    const { scope } = await this.open(user);
    assertCrmShop(scope, shopId);
    return managesShop(scope, shopId) ? assignees(this.prisma, scope.companyId, shopId) : (await assignees(this.prisma, scope.companyId, shopId)).filter((one) => one.id === scope.userId);
  }

  // ── people ────────────────────────────────────────────────────────────────

  /** The people that fit, of those this person may see. */
  peopleWhere(scope: CrmScope, q: string | undefined): Prisma.CrmContactWhereInput {
    const has = { contains: q?.trim() ?? '', mode: 'insensitive' as const };
    return { AND: [visibleContacts(scope), ...(q?.trim() ? [{ OR: [{ name: has }, { phone: has }, { email: has }, { organisation: { name: has } }] }] : [])] };
  }

  async people(user: RequestUser, q: string | undefined, page = 1, limit = 25) {
    const { scope } = await this.open(user);
    const where = this.peopleWhere(scope, q);
    const [rows, total] = await Promise.all([
      this.prisma.crmContact.findMany({ where, orderBy: [{ name: 'asc' }, { id: 'asc' }], skip: (page - 1) * limit, take: limit, include: { organisation: { select: { name: true } }, shop: { select: { id: true, shopName: true } }, leads: { where: visibleLeads(scope), orderBy: { createdAt: 'desc' }, select: { id: true, need: true, statusKey: true, createdAt: true } } } }),
      this.prisma.crmContact.count({ where }),
    ]);
    return { items: rows.map((row) => ({ id: row.id, name: row.name, phone: row.phone, email: row.email, city: row.city, organisation: row.organisation?.name ?? null, customerId: row.customerId, shop: row.shop && { id: row.shop.id, name: row.shop.shopName }, leads: row.leads })), total, page, limit };
  }

  async organisations(user: RequestUser, q: string | undefined, page = 1, limit = 25) {
    const { scope } = await this.open(user);
    const where: Prisma.CrmOrganisationWhereInput = { AND: [visibleOrganisations(scope), ...(q?.trim() ? [{ name: { contains: q.trim(), mode: 'insensitive' as const } }] : [])] };
    const [rows, total] = await Promise.all([
      this.prisma.crmOrganisation.findMany({ where, orderBy: [{ name: 'asc' }, { id: 'asc' }], skip: (page - 1) * limit, take: limit, include: { shop: { select: { id: true, shopName: true } }, contacts: { where: visibleContacts(scope), select: { id: true, name: true, leads: { where: visibleLeads(scope), select: { id: true } } } } } }),
      this.prisma.crmOrganisation.count({ where }),
    ]);
    return { items: rows.map((row) => ({ id: row.id, name: row.name, gstin: row.gstin, city: row.city, shop: row.shop && { id: row.shop.id, name: row.shop.shopName }, people: row.contacts.map(({ id, name }) => ({ id, name })), leads: row.contacts.reduce((sum, one) => sum + one.leads.length, 0) })), total, page, limit };
  }

  /** Two contacts of one shop are the same person. Needs a manager; the whole company's right when other shops know them too. */
  async merge(user: RequestUser, { keepId, otherId }: MergePeopleDto) {
    const { scope } = await this.open(user);
    if (keepId === otherId) throw new BadRequestException('Choose two different people');
    await this.prisma.$transaction(async (tx) => {
      const find = (id: string) => tx.crmContact.findFirst({ where: { AND: [visibleContacts(scope), { id }] } });
      const [keep, other] = [await find(keepId), await find(otherId)];
      if (!keep || !other) throw leadNotFound();
      if (keep.shopId !== other.shopId || !managesShop(scope, keep.shopId)) throw new ForbiddenException('Only a manager of this shop merges its people');
      for (const personId of [...new Set([keep.personId, other.personId])].sort()) await lockPerson(tx, personId);
      // One person already: only the two contacts become one.
      const samePerson = keep.personId === other.personId;
      const elsewhere = samePerson ? [] : await tx.crmContact.findMany({ where: { companyId: scope.companyId, personId: other.personId, id: { not: other.id } } });
      if (elsewhere.some((one) => one.shopId !== keep.shopId) && !scope.company) throw new ForbiddenException('This person is also known in another shop. Ask the owner to merge them');
      for (const contact of [other, ...elsewhere]) {
        // Other contacts stay as they are and only follow to the kept person.
        const twin = contact.id === other.id ? keep : null;
        if (!twin) {
          await tx.crmContact.update({ where: { id: contact.id }, data: { personId: keep.personId } });
          await tx.crmLead.updateMany({ where: { contactId: contact.id }, data: { personId: keep.personId } });
          continue;
        }
        const leads = await tx.crmLead.findMany({ where: { contactId: contact.id }, select: { id: true, companyId: true } });
        await tx.crmLead.updateMany({ where: { contactId: contact.id }, data: { personId: keep.personId, contactId: twin.id } });
        const answers = { ...(contact.answers as object), ...Object.fromEntries(Object.entries(twin.answers as object).filter(([, value]) => value !== null)) };
        const missing = Object.fromEntries((['phone', 'phoneDigits', 'email', 'city', 'organisationId', 'customerId', 'ownerId', 'createdById', ...(twin.birthDay ? [] : (['birthDay', 'birthMonth', 'birthYear'] as const))] as const).filter((field) => !twin[field] && contact[field]).map((field) => [field, contact[field]]));
        await tx.crmContact.update({ where: { id: twin.id }, data: { ...missing, answers } });
        await tx.crmPeriod.updateMany({ where: { contactId: contact.id }, data: { contactId: twin.id } });
        await tx.crmDeal.updateMany({ where: { contactId: contact.id }, data: { contactId: twin.id } });
        await tx.crmTask.updateMany({ where: { contactId: contact.id }, data: { contactId: twin.id } });
        await tx.crmComplaint.updateMany({ where: { contactId: contact.id }, data: { contactId: twin.id } });
        await tx.crmMeeting.updateMany({ where: { contactId: contact.id }, data: { contactId: twin.id } });
        await tx.crmVisit.updateMany({ where: { contactId: contact.id }, data: { contactId: twin.id } });
        // Both can have come to one meeting, and both can have a role in one deal: the one that stays keeps its own.
        await tx.crmMeetingPerson.deleteMany({ where: { contactId: contact.id, meeting: { people: { some: { contactId: twin.id } } } } });
        await tx.crmMeetingPerson.updateMany({ where: { contactId: contact.id }, data: { contactId: twin.id } });
        await tx.crmDealContact.deleteMany({ where: { contactId: contact.id, deal: { contacts: { some: { contactId: twin.id } } } } });
        await tx.crmDealContact.updateMany({ where: { contactId: contact.id }, data: { contactId: twin.id } });
        await tx.crmContact.delete({ where: { id: contact.id } });
        for (const lead of leads) await addEvent(tx, lead, 'MERGED', user.id, { data: { from: contact.name, into: twin.name } });
      }
      if (keep.personId !== other.personId) {
        await tx.crmContactPoint.updateMany({ where: { personId: other.personId }, data: { personId: keep.personId } });
        await tx.crmConversation.updateMany({ where: { personId: other.personId }, data: { personId: keep.personId } });
        await tx.crmPerson.update({ where: { id: other.personId }, data: { mergedIntoId: keep.personId } });
      }
    });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'crm_contact', entityId: keepId, metadata: { mergedContactId: otherId }, reason: 'Two people merged' });
    return { id: keepId };
  }
}

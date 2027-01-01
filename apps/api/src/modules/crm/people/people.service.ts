import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, type Prisma } from '@prisma/client';
import { isValidGstin } from '../../../common/utils/gstin';
import type { RequestUser } from '../../../common/types/request-user';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { assertCrmShop, managesShop, visibleContacts, visibleOrganisations, type CrmScope } from '../access/crm-access';
import { ContactPermissionService } from '../contact/contact-permission.service';
import { cleanAnswers } from '../leads/answers';
import { LeadsService } from '../leads/leads.service';
import { businessDate } from '../../../common/utils/business-date';
import { companyTimeZone } from '../../../common/utils/tenant-today';
import { NO_BIRTHDAY, birthdayText, birthdaysOn, readBirthday } from '../loyalty/birthday';
import { assertFeature } from '../setup/crm-features';
import { assertChecks } from '../setup/checks';
import type { CrmSetup } from '../setup/crm-setup.schema';
import { CustomerPartsService } from './customer-parts.service';
import type { AddOrganisationDto, AddPersonDto, ChangeOrganisationDto, ChangePersonDto, MergeOrganisationsDto } from './people.dto';
import { changePoints, digitsOf, findOrMakePerson, lockPerson, organisationOf, pointsOf } from './same-person';

type Tx = Prisma.TransactionClient;

const PERSON = {
  organisation: { select: { id: true, name: true } },
  shop: { select: { id: true, shopName: true } },
  owner: { select: { id: true, name: true, email: true } },
  customer: { select: { id: true, customerCode: true, customerName: true } },
  leads: { orderBy: { createdAt: 'desc' }, take: 1, select: { enquiryAt: true } },
} satisfies Prisma.CrmContactInclude;
/** People of one company that its page reads. A company with more is a list, not a page. */
const MOST_PEOPLE = 500;
/** How deep companies may stand in each other. */
const MOST_LEVELS = 10;

const shopJson = (shop: { id: string; shopName: string } | null) => shop && { id: shop.id, name: shop.shopName };
const personNotFound = () => new NotFoundException('Person not found');
const organisationNotFound = () => new NotFoundException('Company not found');

/** The pages of a person and of a company (#1171). Who sees which is decided in `access/crm-access.ts`. */
@Injectable()
export class PeopleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly leads: LeadsService,
    private readonly parts: CustomerPartsService,
    private readonly permissions: ContactPermissionService,
    private readonly audit: AuditService,
  ) {}

  // ── a person ──────────────────────────────────────────────────────────────

  async person(user: RequestUser, id: string) {
    const opened = await this.leads.open(user);
    const { scope, setup } = opened;
    const row = await this.prisma.crmContact.findFirst({ where: { AND: [visibleContacts(scope), { id }] }, include: PERSON });
    if (!row) throw personNotFound();
    const [parts, permissions, knownElsewhere, company] = await Promise.all([
      this.parts.of(user, opened, [row]),
      this.permissions.forLead({ companyId: scope.companyId, shopId: row.shopId, personId: row.personId, enquiryAt: row.leads[0]?.enquiryAt ?? row.createdAt }),
      this.leads.knownElsewhere(scope, row.personId, row.shopId),
      row.organisation ? this.prisma.crmOrganisation.count({ where: { AND: [visibleOrganisations(scope), { id: row.organisation.id }] } }) : 0,
    ]);
    return {
      id: row.id, name: row.name, phone: row.phone, email: row.email, city: row.city, answers: row.answers, createdAt: row.createdAt,
      organisation: row.organisation && { ...row.organisation, mayOpen: company > 0 },
      // The same right as for the customer's own page.
      customer: row.customer && parts.orders !== null ? { id: row.customer.id, code: row.customer.customerCode, name: row.customer.customerName } : null,
      isCustomer: row.customerId !== null, customerId: row.customerId, birthday: setup.features.loyalty ? birthdayText(row) : null,
      shop: shopJson(row.shop), owner: row.owner && { id: row.owner.id, name: row.owner.name ?? row.owner.email },
      permissions, knownElsewhere, manages: managesShop(scope, row.shopId), parts,
    };
  }

  /** Whose birthday it is today, of the people this person may see. Null while it is switched off. */
  async birthdays(user: RequestUser) {
    const { scope, setup } = await this.leads.open(user);
    if (!setup.features.loyalty) return null;
    const today = businessDate(new Date(), await companyTimeZone(this.prisma, scope.companyId));
    return this.prisma.crmContact.findMany({ where: { AND: [visibleContacts(scope), { OR: birthdaysOn(today) }] }, orderBy: [{ name: 'asc' }, { id: 'asc' }], take: 50, select: { id: true, name: true, phone: true } });
  }

  async addPerson(user: RequestUser, dto: AddPersonDto) {
    const { scope, setup } = await this.leads.open(user);
    assertCrmShop(scope, dto.shopId);
    if (dto.birthday) assertFeature(setup, 'loyalty');
    const birthday = dto.birthday ? readBirthday(dto.birthday) : NO_BIRTHDAY;
    const answers = ownAnswers(setup, 'person', dto.answers);
    assertChecks(setup, 'person', { ...answers, phone: dto.phone, email: dto.email, city: dto.city });
    const phone = dto.phone?.trim() || null;
    const id = await this.prisma.$transaction(async (tx) => {
      const personId = await findOrMakePerson(tx, scope.companyId, pointsOf(dto));
      await lockPerson(tx, personId);
      const known = await tx.crmContact.findFirst({ where: { AND: [visibleContacts(scope), { personId, shopId: dto.shopId }] }, orderBy: { createdAt: 'asc' }, select: { id: true, name: true } });
      if (known) throw new ConflictException({ code: 'KNOWN_PERSON', message: `You know this person already: ${known.name}`, details: { id: known.id } });
      if (dto.organisationId && (await tx.crmOrganisation.count({ where: { AND: [visibleOrganisations(scope), { id: dto.organisationId, shopId: dto.shopId }] } })) === 0) throw organisationNotFound();
      const organisationId = dto.organisationId ?? (await organisationOf(tx, scope.companyId, dto.shopId, dto));
      const made = await tx.crmContact.create({
        data: { companyId: scope.companyId, shopId: dto.shopId, personId, organisationId, name: dto.name, phone, phoneDigits: digitsOf(phone), email: dto.email?.toLowerCase() ?? null, city: dto.city ?? null, ...birthday, answers, ownerId: user.id, createdById: user.id },
        select: { id: true },
      });
      await this.permissions.record(tx, { companyId: scope.companyId, shopId: dto.shopId, personId, actorId: user.id }, dto.agreed ?? [], { given: true, basis: 'PERMISSION', text: 'Agreed when the person was added', source: 'Person page' });
      return made.id;
    });
    await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'crm_contact', entityId: id, metadata: {} });
    return this.person(user, id);
  }

  async changePerson(user: RequestUser, id: string, dto: ChangePersonDto) {
    const { scope, setup } = await this.leads.open(user);
    if (dto.birthday !== undefined) assertFeature(setup, 'loyalty');
    const answers = ownAnswers(setup, 'person', dto.answers);
    const fields = [...(['name', 'phone', 'email', 'city', 'organisation', 'birthday'] as const).filter((one) => dto[one] !== undefined), ...Object.keys(answers)];
    await this.prisma.$transaction(async (tx) => {
      const find = () => tx.crmContact.findFirst({ where: { AND: [visibleContacts(scope), { id }] } });
      const before = await find();
      if (!before) throw personNotFound();
      await lockPerson(tx, before.personId);
      // Merged into another one in the meantime: there is nothing left to change.
      const row = await find();
      if (!row || row.personId !== before.personId) throw personNotFound();
      if (dto.phone !== undefined || dto.email !== undefined) await changePoints(tx, scope.companyId, row, { phone: dto.phone, email: dto.email });
      const data: Prisma.CrmContactUncheckedUpdateInput = {};
      if (dto.name !== undefined) data.name = dto.name;
      if (dto.phone !== undefined) Object.assign(data, { phone: dto.phone, phoneDigits: digitsOf(dto.phone) });
      if (dto.email !== undefined) data.email = dto.email?.toLowerCase() ?? null;
      if (dto.city !== undefined) data.city = dto.city;
      if (dto.birthday !== undefined) Object.assign(data, dto.birthday ? readBirthday(dto.birthday) : NO_BIRTHDAY);
      if (dto.organisation !== undefined) data.organisationId = await organisationOf(tx, scope.companyId, row.shopId, { organisation: dto.organisation, city: dto.city ?? row.city });
      if (dto.answers) data.answers = { ...(row.answers as object), ...answers };
      const changed = await tx.crmContact.update({ where: { id }, data });
      assertChecks(setup, 'person', { ...(changed.answers as object), phone: changed.phone, email: changed.email, city: changed.city });
    });
    if (fields.length > 0) await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'crm_contact', entityId: id, metadata: { fields } });
    return this.person(user, id);
  }

  // ── a company ─────────────────────────────────────────────────────────────

  async organisation(user: RequestUser, id: string) {
    const opened = await this.leads.open(user);
    const { scope } = opened;
    const row = await this.prisma.crmOrganisation.findFirst({
      where: { AND: [visibleOrganisations(scope), { id }] },
      include: {
        shop: { select: { id: true, shopName: true } },
        parent: { select: { id: true, name: true } },
        parts: { where: visibleOrganisations(scope), orderBy: [{ name: 'asc' }, { id: 'asc' }], take: 100, select: { id: true, name: true, city: true } },
        contacts: { where: visibleContacts(scope), orderBy: [{ name: 'asc' }, { id: 'asc' }], take: MOST_PEOPLE, select: { id: true, name: true, phone: true, email: true, customerId: true, shopId: true } },
      },
    });
    if (!row) throw organisationNotFound();
    const [parts, parent] = await Promise.all([
      this.parts.of(user, opened, row.contacts.length > 0 ? row.contacts : [{ id: NOBODY, customerId: null, shopId: row.shopId }]),
      row.parent ? this.prisma.crmOrganisation.count({ where: { AND: [visibleOrganisations(scope), { id: row.parent.id }] } }) : 0,
    ]);
    return {
      id: row.id, name: row.name, gstin: row.gstin, gstinWrong: Boolean(row.gstin) && !isValidGstin(row.gstin), city: row.city, answers: row.answers, createdAt: row.createdAt,
      shop: shopJson(row.shop), parent: row.parent && parent > 0 ? row.parent : null, branches: row.parts,
      people: row.contacts.map(({ id: contactId, name, phone, email, customerId }) => ({ id: contactId, name, phone, email, isCustomer: customerId !== null })),
      manages: managesShop(scope, row.shopId), parts,
    };
  }

  async addOrganisation(user: RequestUser, dto: AddOrganisationDto) {
    const { scope, setup } = await this.leads.open(user);
    assertCrmShop(scope, dto.shopId);
    const answers = ownAnswers(setup, 'company', dto.answers);
    assertChecks(setup, 'company', { ...answers, gstin: dto.gstin, city: dto.city });
    const id = await this.prisma.$transaction(async (tx) => {
      const known = await tx.crmOrganisation.findFirst({ where: { AND: [visibleOrganisations(scope), { shopId: dto.shopId, name: { equals: dto.name, mode: 'insensitive' } }] }, select: { id: true, name: true } });
      if (known) throw new ConflictException({ code: 'KNOWN_ORGANISATION', message: `You have this company already: ${known.name}`, details: { id: known.id } });
      if (dto.parentId) await this.parentIn(tx, scope, { id: null, shopId: dto.shopId }, dto.parentId);
      return (await tx.crmOrganisation.create({ data: { companyId: scope.companyId, shopId: dto.shopId, name: dto.name, gstin: dto.gstin ?? null, city: dto.city ?? null, parentId: dto.parentId ?? null, answers, ownerId: user.id, createdById: user.id }, select: { id: true } })).id;
    });
    await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'crm_organisation', entityId: id, metadata: {} });
    return this.organisation(user, id);
  }

  async changeOrganisation(user: RequestUser, id: string, dto: ChangeOrganisationDto) {
    const { scope, setup } = await this.leads.open(user);
    const answers = ownAnswers(setup, 'company', dto.answers);
    const fields = (['name', 'gstin', 'city', 'parentId'] as const).filter((one) => dto[one] !== undefined);
    await this.prisma.$transaction(async (tx) => {
      const row = await tx.crmOrganisation.findFirst({ where: { AND: [visibleOrganisations(scope), { id }] }, select: { id: true, shopId: true, answers: true } });
      if (!row) throw organisationNotFound();
      if (dto.parentId) await this.parentIn(tx, scope, row, dto.parentId);
      const changed = await tx.crmOrganisation.update({ where: { id }, data: { ...Object.fromEntries(fields.map((one) => [one, dto[one]])), ...(dto.answers ? { answers: { ...(row.answers as object), ...answers } } : {}) } });
      assertChecks(setup, 'company', { ...(changed.answers as object), gstin: changed.gstin, city: changed.city });
    });
    const said = [...fields, ...Object.keys(answers)];
    if (said.length > 0) await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'crm_organisation', entityId: id, metadata: { fields: said } });
    return this.organisation(user, id);
  }

  /** Two companies of one shop are the same one. Its people and its parts go to the one that stays. */
  async mergeOrganisations(user: RequestUser, { keepId, otherId }: MergeOrganisationsDto) {
    const { scope } = await this.leads.open(user);
    if (keepId === otherId) throw new BadRequestException('Choose two different companies');
    await this.prisma.$transaction(async (tx) => {
      const find = (id: string) => tx.crmOrganisation.findFirst({ where: { AND: [visibleOrganisations(scope), { id }] } });
      const before = await find(keepId);
      if (!before) throw organisationNotFound();
      await this.lockTree(tx, scope.companyId, before.shopId);
      const [keep, other] = [await find(keepId), await find(otherId)];
      if (!keep || !other) throw organisationNotFound();
      if (keep.shopId !== other.shopId || !managesShop(scope, keep.shopId)) throw new ForbiddenException('Only a manager of this shop merges its companies');
      const above = await this.above(tx, keepId);
      await tx.crmContact.updateMany({ where: { organisationId: otherId }, data: { organisationId: keepId } });
      await tx.crmOrganisation.updateMany({ where: { parentId: otherId, id: { not: keepId } }, data: { parentId: keepId } });
      // The one that stays takes the other's place above it, and never stands below its own parts.
      const below = (await this.above(tx, otherId)).includes(keepId);
      const parentId = above.includes(otherId) ? other.parentId : (keep.parentId ?? (below ? null : other.parentId));
      await tx.crmOrganisation.update({ where: { id: keepId }, data: { parentId, gstin: keep.gstin ?? other.gstin, city: keep.city ?? other.city, answers: { ...(other.answers as object), ...Object.fromEntries(Object.entries(keep.answers as object).filter(([, value]) => value !== null)) }, ownerId: keep.ownerId ?? other.ownerId, createdById: keep.createdById ?? other.createdById } });
      await tx.crmTask.updateMany({ where: { organisationId: otherId }, data: { organisationId: keepId } });
      await tx.crmOrganisation.delete({ where: { id: otherId } });
    });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'crm_organisation', entityId: keepId, metadata: { mergedOrganisationId: otherId }, reason: 'Two companies merged' });
    return { id: keepId };
  }

  /** Whether a company may stand under `parentId`: one of the same shop that the person sees, and none of its own parts. */
  private async parentIn(tx: Tx, scope: CrmScope, child: { id: string | null; shopId: string | null }, parentId: string): Promise<void> {
    await this.lockTree(tx, scope.companyId, child.shopId);
    const parent = await tx.crmOrganisation.findFirst({ where: { AND: [visibleOrganisations(scope), { id: parentId, shopId: child.shopId }] }, select: { id: true } });
    if (!parent) throw new BadRequestException('Choose a company of the same shop');
    const above = [parentId, ...(await this.above(tx, parentId))];
    if (child.id && above.includes(child.id)) throw new BadRequestException('A company cannot be a part of itself or of one of its own parts');
    if (above.length >= MOST_LEVELS) throw new BadRequestException(`Companies can stand in each other ${MOST_LEVELS} deep`);
  }

  /** Two people who move companies under each other at the same moment would make a circle. */
  private async lockTree(tx: Tx, companyId: string, shopId: string | null): Promise<void> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`crm-organisations:${companyId}:${shopId ?? ''}`}))`;
  }

  /** The companies above one, the nearest first. */
  private async above(tx: Tx, id: string): Promise<string[]> {
    const found: string[] = [];
    for (let at: string | null = id; at && found.length <= MOST_LEVELS * 2; ) {
      const next: string | null = (await tx.crmOrganisation.findUnique({ where: { id: at }, select: { parentId: true } }))?.parentId ?? null;
      if (!next || found.includes(next)) break;
      found.push(next);
      at = next;
    }
    return found;
  }
}

/** What was typed into the shop's own fields of a person or a company, checked by their type. */
const ownAnswers = (setup: CrmSetup, of: 'person' | 'company', given: Record<string, unknown> = {}) => cleanAnswers({ questions: [], fields: setup.moreFields[of] }, given);

/** Stands for "no person": a company without people has no leads, but its parts are still allowed or not. */
const NOBODY = '00000000-0000-0000-0000-000000000000';

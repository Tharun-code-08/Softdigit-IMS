import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, CrmStatusKind, Prisma, type CrmImport } from '@prisma/client';
import { FileRejectedError, detectHeaderRow, detectKind, parseSpreadsheet, sanitizeFileName, sha256 } from '../../../common/spreadsheets/file-inspection';
import { commentedRecords } from '../../../common/record-comments/commented';
import type { RequestUser } from '../../../common/types/request-user';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { assertCrmShop, managesShop, type CrmScope } from '../access/crm-access';
import { ContactPermissionService } from '../contact/contact-permission.service';
import { Assigner, assignees, teamOf } from '../leads/lead-assignment';
import { FACT_RULE } from '../leads/lead-status';
import { LeadsService } from '../leads/leads.service';
import { digitsOf, pointsOf } from '../people/same-person';
import { FACT_STATUS } from '../setup/crm-setup.schema';
import type { CheckLeadImportDto, SaveLeadImportDto } from './import.dto';
import { IMPORT_TARGETS, guessColumns, headingRow, readRow, type ColumnMap, type ReadRow } from './import-rows';
import { assertShown } from '../access/hidden-fields';

export const MOST_ROWS = 2000;
/** With empty lines in between. */
const MOST_LINES = 10_000;
export const MOST_BYTES = 5 * 1024 * 1024;
type File = Pick<Express.Multer.File, 'buffer' | 'originalname'>;
type Table = { headers: string[]; rows: { cells: string[]; row: number }[]; checksum: string; fileName: string };
type Tx = Prisma.TransactionClient;

const refused = (message: string) => new BadRequestException({ code: 'BAD_FILE', message });
export const tooLarge = () => refused('This file is larger than 5 MB. Split it into two.');

@Injectable()
export class CrmImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly leads: LeadsService,
    private readonly permissions: ContactPermissionService,
    private readonly audit: AuditService,
  ) {}

  /** Step 1: what is in the file, and where its columns probably go. The file is not kept. */
  read(file: File | undefined) {
    const { headers, rows, fileName } = this.table(file);
    return { fileName, rows: rows.length, headers, columns: guessColumns(headers), firstRow: rows[0]?.cells ?? [], targets: IMPORT_TARGETS.map(({ key, label }) => ({ key, label })) };
  }

  /** Step 3: every row, with what would happen to it. Nothing is saved. */
  async check(user: RequestUser, file: File | undefined, { columns, shopId }: CheckLeadImportDto) {
    const { scope } = await this.leads.open(user);
    assertCrmShop(scope, shopId);
    const rows = this.rowsOf(this.table(file), columns);
    const known = await this.knownRows(this.prisma, scope.companyId, shopId, rows);
    const result = rows.map((one) => ({ ...one, known: !one.problem && known.has(one.row) }));
    const errors = result.filter((one) => one.problem);
    return {
      rows: rows.length,
      fresh: result.filter((one) => !one.problem && !one.known).length,
      known: result.filter((one) => one.known).length,
      errors: errors.length,
      // The page shows a part; the rows to repair come whole.
      sample: result.slice(0, 100),
      problems: errors,
    };
  }

  /** Step 4: saves the good rows in one go, or none. */
  async save(user: RequestUser, file: File | undefined, dto: SaveLeadImportDto) {
    const { scope, setup, hidden } = await this.leads.open(user);
    assertShown(hidden, dto.columns.includes('budget') ? ['budget'] : []);
    assertCrmShop(scope, dto.shopId);
    const source = setup.sources.find((one) => one.key === dto.sourceKey && one.active);
    if (!source) throw new BadRequestException('Choose where the list comes from');
    if (dto.agreed !== 'unknown' && !dto.proof?.trim()) throw new BadRequestException('Say how these people agreed');
    const table = this.table(file);
    const before = await this.prisma.crmImport.findFirst({ where: { companyId: scope.companyId, key: dto.key } });
    if (before) return this.repeated(before, table.checksum);
    await this.assertOwner(scope, dto);
    const all = this.rowsOf(table, dto.columns);
    const good = all.filter((one) => !one.problem);
    if (good.length === 0) throw new BadRequestException('No row can be imported');

    try {
      const { made, owners } = await this.prisma.$transaction(
        async (tx) => {
          // One list at a time per company, so two lists with the same new people make each of them once.
          await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`crm-import:${scope.companyId}`}))::text`;
          const known = await this.knownRows(tx, scope.companyId, dto.shopId, good);
          const rows = dto.known === 'skip' ? good.filter((one) => !known.has(one.row)) : good;
          const knownAdded = rows.filter((one) => known.has(one.row)).length;
          const batch = await tx.crmImport.create({ data: { companyId: scope.companyId, shopId: dto.shopId, key: dto.key, checksum: table.checksum, fileName: table.fileName, rows: all.length, added: rows.length, known: knownAdded, skipped: all.length - rows.length, createdById: user.id } });
          const owners = await this.write(tx, user, scope, setup, batch, rows, dto, source.name);
          for (const [ownerId, leadIds] of owners) if (ownerId !== user.id) await this.leads.tellOwner(tx, scope.companyId, ownerId, leadIds.length, leadIds[0]);
          return { made: batch, owners };
        },
        { timeout: 60_000, maxWait: 15_000 },
      );
      await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'crm_import', entityId: made.id, newValues: { fileName: made.fileName, added: made.added, skipped: made.skipped } });
      return { ...this.json(made), owners: await this.ownerNames(owners) };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const twin = await this.prisma.crmImport.findFirst({ where: { companyId: scope.companyId, key: dto.key } });
        if (twin) return this.repeated(twin, table.checksum);
      }
      throw error;
    }
  }

  async list(user: RequestUser) {
    const { scope } = await this.leads.open(user);
    const rows = await this.prisma.crmImport.findMany({ where: { companyId: scope.companyId, shopId: { in: scope.shopIds } }, orderBy: { createdAt: 'desc' }, take: 50 });
    return rows.map((row) => ({ ...this.json(row), mayTakeBack: !row.takenBackAt && (row.createdById === user.id || managesShop(scope, row.shopId)) }));
  }

  /** Removes the leads of a list that nobody has worked on. */
  async takeBack(user: RequestUser, id: string) {
    const { scope } = await this.leads.open(user);
    const batch = await this.prisma.crmImport.findFirst({ where: { id, companyId: scope.companyId, shopId: { in: scope.shopIds } } });
    if (!batch) throw new NotFoundException('Import not found');
    if (batch.createdById !== user.id && !managesShop(scope, batch.shopId)) throw new ForbiddenException('Only the person who imported the list, or a manager, takes it back');
    if (batch.takenBackAt) throw new ConflictException({ code: 'TAKEN_BACK', message: 'This import was taken back already' });
    const removed = await this.prisma.$transaction(
      async (tx) => {
      // Nobody adds a lead for these people, and nobody works on these leads, until this is done.
      await tx.$queryRaw`SELECT 1 FROM crm_people WHERE id IN (SELECT person_id FROM crm_leads WHERE import_id = ${id}::uuid) ORDER BY id FOR UPDATE`;
      await tx.$queryRaw`SELECT 1 FROM crm_leads WHERE import_id = ${id}::uuid ORDER BY id FOR UPDATE`;
      const untouched: Prisma.CrmLeadWhereInput = {
        importId: id,
        statusKind: { in: [CrmStatusKind.NEW, CrmStatusKind.WORKING] },
        activities: { none: {} },
        // Somebody who wrote in is more than a line of a list.
        periods: { none: {} },
        deals: { none: {} },
        // The import wrote its events in the first milliseconds; everything later was done by somebody.
        events: { none: { createdAt: { gt: new Date(batch.createdAt.getTime() + 10) } } },
      };
      const quiet = await tx.crmLead.findMany({ where: untouched, select: { id: true, contactId: true, personId: true } });
      const commented = await commentedRecords(tx, scope.companyId, 'LEAD', quiet.map((one) => one.id));
      const leads = quiet.filter((one) => !commented.has(one.id));
      await tx.crmLead.deleteMany({ where: { id: { in: leads.map((one) => one.id) } } });
      const alone: Prisma.CrmContactWhereInput = { id: { in: leads.map((one) => one.contactId) }, customerId: null, createdById: null, leads: { none: {} }, periods: { none: {} } };
      await tx.crmContact.deleteMany({ where: alone });
      await tx.crmPerson.deleteMany({ where: { id: { in: leads.map((one) => one.personId) }, contacts: { none: {} }, leads: { none: {} }, conversations: { none: {} }, contactPoints: { none: { permissions: { some: { NOT: { source: this.mark(id) } } } } } } });
      await tx.crmImport.update({ where: { id }, data: { takenBackAt: new Date() } });
      return leads.length;
      },
      { timeout: 60_000, maxWait: 15_000 },
    );
    await this.audit.logTenant(user, { action: AuditAction.DELETE, entityType: 'crm_import', entityId: id, oldValues: { leads: removed } });
    return { removed, kept: batch.added - removed };
  }

  // ── inside ────────────────────────────────────────────────────────────────

  private mark = (id: string) => `Import ${id}`;

  private json = (row: CrmImport) => ({ id: row.id, fileName: row.fileName, shopId: row.shopId, rows: row.rows, added: row.added, known: row.known, skipped: row.skipped, createdAt: row.createdAt, takenBackAt: row.takenBackAt });

  private repeated(before: CrmImport, checksum: string) {
    if (before.checksum !== checksum) throw new ConflictException({ code: 'KEY_USED', message: 'Something went wrong. Check the file again.' });
    return { ...this.json(before), owners: [] };
  }

  private table(file: File | undefined): Table {
    if (!file) throw refused('Choose an Excel or CSV file.');
    try {
      const sheets = parseSpreadsheet(detectKind(file.originalname, '', file.buffer), file.buffer, MOST_LINES);
      const rows = sheets.find((sheet) => sheet.rows.length > 1)?.rows ?? [];
      // Cut off here, rows would be lost without a word.
      if (rows.length >= MOST_LINES) throw refused(`This file has more than ${MOST_ROWS} rows. Split it into two.`);
      const head = headingRow(rows) ?? detectHeaderRow(rows) - 1;
      const headers = (rows[head] ?? []).map((cell) => cell.trim());
      const body = rows.map((cells, i) => ({ cells, row: i + 1 })).slice(head + 1).filter(({ cells }) => cells.some((cell) => cell.trim()));
      if (body.length === 0) throw refused('This file has no rows under its headings.');
      if (body.length > MOST_ROWS) throw refused(`This file has more than ${MOST_ROWS} rows. Split it into two.`);
      return { headers, rows: body, checksum: sha256(file.buffer), fileName: sanitizeFileName(file.originalname) };
    } catch (error) {
      if (error instanceof FileRejectedError) throw refused(error.message);
      throw error;
    }
  }

  private rowsOf({ headers, rows }: Table, columns: ColumnMap): ReadRow[] {
    if (columns.length !== headers.length) throw new BadRequestException('The columns do not belong to this file');
    if (!columns.includes('name') && !columns.includes('organisation')) throw new BadRequestException('Choose the column with the name');
    if (!columns.includes('phone') && !columns.includes('email')) throw new BadRequestException('Choose the column with the phone number or the email');
    return rows.map(({ cells, row }) => readRow(cells, columns, row));
  }

  private async assertOwner(scope: CrmScope, dto: SaveLeadImportDto): Promise<void> {
    if (dto.owner === 'rule' || dto.owner === 'none') return;
    if (dto.owner !== scope.userId && !managesShop(scope, dto.shopId)) throw new ForbiddenException('Only a manager gives leads to others');
    if (!(await assignees(this.prisma, scope.companyId, dto.shopId)).some((one) => one.id === dto.owner)) throw new BadRequestException('This person cannot work leads of this shop');
  }

  /** Rows whose person this shop knows. That another shop knows them is not told here. */
  private async knownRows(db: Tx | PrismaService, companyId: string, shopId: string, rows: ReadRow[]): Promise<Set<number>> {
    const persons = await this.personsOf(db, companyId, rows);
    const ids = [...new Set(persons.values())];
    const contacts = new Set((await db.crmContact.findMany({ where: { companyId, shopId, personId: { in: ids } }, select: { personId: true } })).map((one) => one.personId));
    return new Set(rows.filter((one) => persons.has(one.row) && contacts.has(persons.get(one.row)!)).map((one) => one.row));
  }

  /** The person of each row that has one already; the phone decides. */
  private async personsOf(db: Tx | PrismaService, companyId: string, rows: ReadRow[]): Promise<Map<number, string>> {
    const values = [...new Set(rows.filter((one) => !one.problem).flatMap((one) => pointsOf(one).map((point) => point.value)))];
    const found = new Map((await db.crmContactPoint.findMany({ where: { companyId, value: { in: values } }, select: { value: true, personId: true } })).map((one) => [one.value, one.personId]));
    return new Map(rows.flatMap((one) => { const hit = pointsOf(one).map((point) => found.get(point.value)).find(Boolean); return hit ? [[one.row, hit] as const] : []; }));
  }

  private async write(tx: Tx, user: RequestUser, scope: CrmScope, setup: Awaited<ReturnType<LeadsService['open']>>['setup'], batch: CrmImport, rows: ReadRow[], dto: SaveLeadImportDto, sourceName: string): Promise<Map<string, string[]>> {
    const { companyId } = scope;
    const { shopId } = dto;

    // People. The same number twice in the file is one person with two enquiries.
    const point = (one: ReadRow) => pointsOf(one).map(({ kind, value }) => ({ kind, value }));
    const missing = async () => { const have = await this.personsOf(tx, companyId, rows); return { have, none: rows.filter((one) => !have.has(one.row)) }; };
    const { none } = await missing();
    const newPeople = new Map<string, string>();
    const newPoints = none.flatMap((one) => {
      const points = point(one);
      const id = points.map(({ value }) => newPeople.get(value)).find(Boolean) ?? randomUUID();
      for (const { value } of points) if (!newPeople.has(value)) newPeople.set(value, id);
      return points.map((each) => ({ ...each, companyId, personId: newPeople.get(each.value)! }));
    });
    const newIds = [...new Set(newPeople.values())];
    await tx.crmPerson.createMany({ data: newIds.map((id) => ({ id, companyId })) });
    await tx.crmContactPoint.createMany({ data: newPoints, skipDuplicates: true });
    // Somebody typed one of these numbers in at the same moment: theirs counts, and ours goes.
    await tx.crmPerson.deleteMany({ where: { id: { in: newIds }, contactPoints: { none: {} } } });
    const { have: persons } = await missing();

    // Organisations and contacts of the shop.
    const names = [...new Map(rows.filter((one) => one.organisation).map((one) => [one.organisation!.toLowerCase(), one.organisation!])).entries()];
    const known = await tx.crmOrganisation.findMany({ where: { companyId, shopId }, select: { id: true, name: true, gstin: true } });
    const orgs = new Map(known.map((one) => [one.name.toLowerCase(), one.id]));
    const gstins = new Map([...rows].reverse().filter((one) => one.organisation && one.gstin).map((one) => [one.organisation!.toLowerCase(), one.gstin!]));
    const newOrgs = names.filter(([key]) => !orgs.has(key)).map(([key, name]) => { const id = randomUUID(); orgs.set(key, id); return { id, companyId, shopId, name, gstin: gstins.get(key) ?? null }; });
    await tx.crmOrganisation.createMany({ data: newOrgs });
    // A file fills an empty GSTIN and never replaces one.
    for (const one of known) {
      const gstin = one.gstin ? undefined : gstins.get(one.name.toLowerCase());
      if (gstin) await tx.crmOrganisation.update({ where: { id: one.id }, data: { gstin } });
    }
    // Who gets which row, then the relationships: a contact is used again only when that person works with it already
    // (see `reusable`), so a list never opens a colleague's words to somebody else.
    const assigner = new Assigner(tx, companyId, setup);
    const given = new Map<number, { userId: string; rule?: string } | null>();
    for (const one of rows) given.set(one.row, dto.owner === 'rule' ? await assigner.ownerFor({ shopId, city: one.city, productGroup: one.productGroup }) : dto.owner === 'none' ? null : { userId: dto.owner });
    const contactKey = (personId: string, ownerId: string | null) => (setup.shopSeesAll ? personId : `${personId}:${ownerId ?? ''}`);
    const contacts = new Map<string, { id: string; personId: string; customerId: string | null }>();
    for (const { leads: theirs, ...contact } of await tx.crmContact.findMany({ where: { companyId, shopId, personId: { in: [...new Set(persons.values())] } }, orderBy: { createdAt: 'asc' }, select: { id: true, personId: true, customerId: true, leads: { distinct: ['ownerId'], select: { ownerId: true } } } })) {
      for (const { ownerId } of theirs) if (!contacts.has(contactKey(contact.personId, ownerId))) contacts.set(contactKey(contact.personId, ownerId), contact);
    }
    const newContacts: Prisma.CrmContactCreateManyInput[] = [];
    for (const one of rows) {
      const personId = persons.get(one.row)!;
      const key = contactKey(personId, given.get(one.row)?.userId ?? null);
      if (contacts.has(key)) continue;
      const id = randomUUID();
      contacts.set(key, { id, personId, customerId: null });
      newContacts.push({ id, companyId, shopId, personId, organisationId: one.organisation ? orgs.get(one.organisation.toLowerCase())! : null, name: one.name, phone: one.phone, phoneDigits: digitsOf(one.phone), email: one.email, city: one.city });
    }
    await tx.crmContact.createMany({ data: newContacts });

    // Leads.
    const teams = new Map<string, string | null>();
    const owners = new Map<string, string[]>();
    const [first, assigned] = [FACT_STATUS.created, FACT_STATUS.given].map((key) => setup.statuses.find((one) => one.key === key)!);
    const leads: Prisma.CrmLeadCreateManyInput[] = [];
    const events: Prisma.CrmLeadEventCreateManyInput[] = [];
    const nameOf = new Map((await assignees(tx, companyId, shopId)).map((one) => [one.id, one.name]));
    const at = batch.createdAt;
    for (const one of rows) {
      const by = given.get(one.row) ?? null;
      const contact = contacts.get(contactKey(persons.get(one.row)!, by?.userId ?? null))!;
      const id = randomUUID();
      if (by && !teams.has(by.userId)) teams.set(by.userId, await teamOf(tx, companyId, by.userId));
      const status = by ? assigned : first;
      leads.push({
        id, companyId, shopId, personId: contact.personId, contactId: contact.id, customerId: contact.customerId, need: one.need, productGroup: one.productGroup, quantity: one.quantity, budget: one.budget,
        statusKey: status.key, statusKind: status.kind, statusAt: at, ownerId: by?.userId ?? null, teamId: by ? teams.get(by.userId) : null, sourceKey: dto.sourceKey, latestSourceKey: dto.sourceKey, enquiryAt: at, importId: batch.id, createdById: user.id, createdAt: at,
      });
      let step = 0;
      const event = (type: string, more: object, data: Record<string, string | null>) => events.push({ companyId, leadId: id, type, actorId: user.id, createdAt: new Date(at.getTime() + step++), autoSeenAt: at, ...more, data: { importId: batch.id, ...data } });
      event('CREATED', { toStatusKey: first.key }, { source: sourceName, need: one.need.slice(0, 200) });
      if (by) {
        event('OWNER', { rule: by.rule }, { to: nameOf.get(by.userId) ?? null });
        event('STATUS', { fromStatusKey: first.key, toStatusKey: assigned.key, rule: FACT_RULE.given }, {});
        owners.set(by.userId, [...(owners.get(by.userId) ?? []), id]);
      }
    }
    await tx.crmLead.createMany({ data: leads });
    await tx.crmLeadEvent.createMany({ data: events });

    if (dto.agreed !== 'unknown') {
      // Only the numbers and addresses that stand in the list, and none on which the person said stop.
      const points = await tx.crmContactPoint.findMany({ where: { companyId, value: { in: [...new Set(rows.flatMap((one) => point(one).map(({ value }) => value)))] } }, select: { id: true, kind: true, value: true } });
      const stopped = await this.permissions.stopped(tx, companyId, points);
      const purposes = dto.agreed === 'promotion' ? (['ENQUIRY', 'PROMOTION'] as const) : (['ENQUIRY'] as const);
      await tx.crmContactPermission.createMany({
        data: points.flatMap(({ id, kind }) => (kind === 'EMAIL' ? (['EMAIL'] as const) : (['PHONE', 'WHATSAPP'] as const)).filter((channel) => !stopped.has(`${id}:${channel}`)).flatMap((channel) => purposes.map((purpose) => ({ companyId, shopId, contactPointId: id, channel, purpose, given: true, basis: 'PERMISSION' as const, text: 'Agreed, as stated for the imported list', source: this.mark(batch.id), proof: dto.proof!.trim(), createdById: user.id })))),
      });
    }
    return owners;
  }

  private async ownerNames(owners: Map<string, string[]>) {
    const people = await this.prisma.user.findMany({ where: { id: { in: [...owners.keys()] } }, select: { id: true, name: true, email: true } });
    return people.map((one) => ({ id: one.id, name: one.name ?? one.email, leads: owners.get(one.id)!.length }));
  }
}

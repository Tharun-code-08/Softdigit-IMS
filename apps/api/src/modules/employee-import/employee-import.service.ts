import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { AuditAction, Prisma } from '@prisma/client';
import { HrOffice } from '../../common/auth/hr-office.service';
import { holdsPermission } from '../../common/auth/permission-catalog';
import { assertSafeXlsx, detectKind, extensionOf, FileRejectedError, sha256 } from '../../common/spreadsheets/file-inspection';
import { readFirstSheet } from '../../common/spreadsheets/first-sheet';
import type { RequestUser } from '../../common/types/request-user';
import { isWriteConflict } from '../../common/utils/serializable-tx';
import { accessibleShopIds, isShopScopedRole, requireCompanyId } from '../../common/utils/shop-scope';
import { companyToday } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { isTaken, nextEmployeeCodes } from '../employees/employee-number';
import { SECRET_FIELDS, sealedNumber, secretFields, shownNumber, type SecretField } from '../employees/employee-secrets';
import { HISTORY_FIELDS } from '../employees/employees.service';
import { changedFields, recordHrChange, recordHrChanges, type HrChange } from '../employees/hr-history';
import { firstLines, LINE_FIELDS } from '../hr-job/job-lines';
import { lockManagers } from '../hr-job/job-store';
import { about, lockHrSetup } from '../hr-setup/hr-setup-changes';
import { DocumentNumberService } from '../stock/document-number.service';
import type { SavedImportDto, SaveImportDto } from './employee-import.dto';
import { checkFile, type CheckedFile, type Company, type NewPerson, type Sheet } from './import-check';
import { same } from './import-columns';
import { badFile, checkAgain, hasErrors, keyUsed, noFile } from './import-refusals';
import { importTemplate } from './import-template';

type Tx = Prisma.TransactionClient;
type Upload = Pick<Express.Multer.File, 'buffer' | 'originalname'>;
/** Who imports, and what they may do. */
type Who = { user: RequestUser; companyId: string; mayPrivate: boolean };

/** What the file may take unpacked. 500 people need less than one of these. */
const MOST_UNPACKED_BYTES = 20 * 1024 * 1024;
const FROM_A_FILE = 'From an Excel file';
const HISTORY = [...new Set([...HISTORY_FIELDS, ...LINE_FIELDS])];
/** 500 people take a few seconds. */
const PATIENT = { maxWait: 10_000, timeout: 60_000 };
const MOST_ATTEMPTS = 3;

/**
 * New employees from an Excel file: checked, and then saved all together or not at all. Between the two nothing is kept, so
 * the file comes twice. It is read from memory and never written anywhere.
 */
@Injectable()
export class EmployeeImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly hrOffice: HrOffice,
    private readonly numbers: DocumentNumberService,
  ) {}

  async template(user: RequestUser): Promise<Buffer> {
    const who = await this.open(user);
    const [shops, departments] = await Promise.all([
      shopsFor(this.prisma, who),
      this.prisma.department.findMany({ where: { companyId: who.companyId, isActive: true }, orderBy: { name: 'asc' }, select: { name: true } }),
    ]);
    const names = (rows: { name: string }[]) => rows.map(({ name }) => name);
    return importTemplate({ mayPrivate: who.mayPrivate, shops: names(shops.filter(({ isOpen }) => isOpen)), departments: names(departments) });
  }

  async check(user: RequestUser, file: Upload | undefined): Promise<CheckedFile> {
    const who = await this.open(user);
    const { sheet, checksum } = sheetOf(file);
    return checkFile(sheet, checksum, await loadCompany(this.prisma, who, checksum)).result;
  }

  async save(user: RequestUser, file: Upload | undefined, { checked, key }: SaveImportDto): Promise<SavedImportDto> {
    const who = await this.open(user);
    if (!file) throw noFile();
    // Before the file is read again: its people are here by now, and would look like doubles.
    const savedBefore = await findSaved(this.prisma, who.companyId, key, sha256(file.buffer));
    if (savedBefore) return savedBefore;
    const { sheet, checksum } = sheetOf(file);
    for (let attempt = 1; ; attempt += 1) {
      try {
        const { id, saved, isNew } = await this.prisma.$transaction((tx) => this.saveIn(tx, who, { sheet, checksum, checked, key }), PATIENT);
        if (isNew) await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'EMPLOYEE_IMPORT', entityId: id, newValues: { people: saved.people, departments: saved.departments } });
        return saved;
      } catch (error) {
        // Somebody took a number, or a name, at this moment. The next check says so, or the next number is free.
        if (attempt === MOST_ATTEMPTS || !(isTaken(error) || isWriteConflict(error))) throw error;
      }
    }
  }

  /** In the locks of everything that the check looks at and another page can change. */
  private async saveIn(tx: Tx, who: Who, { sheet, checksum, checked, key }: { sheet: Sheet; checksum: string } & SaveImportDto): Promise<{ id: string; saved: SavedImportDto; isNew: boolean }> {
    const { user, companyId } = who;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`hr-import:${companyId}`}, 0))`;
    const savedBefore = await findSaved(tx, companyId, key, checksum);
    if (savedBefore) return { id: key, saved: savedBefore, isNew: false };
    await lockHrSetup(tx, companyId, 'departments');
    await lockManagers(tx, companyId);
    const company = await loadCompany(tx, who, checksum);
    const { result, people } = checkFile(sheet, checksum, company);
    if (result.checked !== checked) throw checkAgain(result);
    if (result.errors) throw hasErrors();

    const departments = await addDepartments(tx, who, result.newDepartments);
    const codes = await this.codesFor(tx, who, people, company);
    const ids = people.map(() => randomUUID());
    const now = people.map((person, place) => ({
      ...recordOf(person),
      id: ids[place],
      employeeCode: codes[place],
      departmentId: person.department && (person.department.id ?? departments.get(same(person.department.name))!),
      reportsToId: person.manager && ('id' in person.manager ? person.manager.id : ids[person.manager.place]),
    }));
    // One statement, so a manager can stand further down than their people.
    await tx.employee.createMany({ data: now.map(({ legalGroup: _group, apprentice: _apprentice, ...record }) => ({ ...record, companyId, createdById: user.id })) });
    const lines = now.map((record) => ({ of: { companyId, employeeId: record.id }, record, ...firstLines(record) }));
    await tx.hrJobLine.createMany({ data: lines.flatMap(({ of, jobs, record: { legalGroup, apprentice } }) => jobs.map((line) => ({ ...line, ...of, legalGroup, apprentice }))) });
    await tx.hrHomeShop.createMany({ data: lines.flatMap(({ of, shops }) => shops.map((line) => ({ ...line, ...of }))) });
    const numbers = people.map(({ numbers }, place) => sealedNumbers({ companyId, employeeId: ids[place] }, numbers));
    await tx.employeeSecret.createMany({ data: numbers.flatMap(({ sealed }) => sealed) });
    await recordHrChanges(tx, user, {
      action: 'EMPLOYEE_ADDED', reason: FROM_A_FILE,
      people: now.map((record, place) => ({ employeeId: record.id, changes: [...changedFields({}, { ...record, apprentice: record.apprentice || null }, HISTORY as never), ...numbers[place].shown] })),
    });

    const saved = { people: people.length, departments: departments.size, firstCode: codes[0], lastCode: codes.at(-1)! };
    const { id } = await tx.hrEmployeeImport.create({ data: { ...saved, companyId, key, checksum, savedById: user.id, savedAt: new Date() }, select: { id: true } });
    return { id, saved, isNew: true };
  }

  /** The typed numbers, and new ones for the others that nobody has, also not in this file. */
  private async codesFor(tx: Tx, { user, companyId }: Who, people: NewPerson[], company: Company): Promise<string[]> {
    const taken = new Set([...company.people, ...people].flatMap(({ employeeCode }) => (employeeCode ? [same(employeeCode)] : [])));
    const count = people.filter(({ employeeCode }) => !employeeCode).length;
    const next = count ? await nextEmployeeCodes(tx, this.numbers, { user, companyId, count, isTaken: async (code) => taken.has(same(code)) }) : [];
    return people.map(({ employeeCode }) => employeeCode ?? next.shift()!);
  }

  private async open(user: RequestUser): Promise<Who> {
    const companyId = requireCompanyId(user);
    (await this.hrOffice.rulesFor(user)).assertMayChangePeople();
    return { user, companyId, mayPrivate: holdsPermission(user.permissions ?? [], 'employee:private') };
  }
}

/** The first sheet. Every cell counts, or the file is refused. */
function sheetOf(file: Upload | undefined): { sheet: Sheet; checksum: string } {
  if (!file || extensionOf(file.originalname) !== 'xlsx') throw noFile();
  const { buffer, originalname } = file;
  try {
    // What a browser calls the file depends on the programs of the computer: its name and its content are enough.
    detectKind(originalname, '', buffer);
    assertSafeXlsx(buffer, MOST_UNPACKED_BYTES);
    return { sheet: readFirstSheet(buffer), checksum: sha256(buffer) };
  } catch (error) {
    if (error instanceof FileRejectedError) throw badFile(error.message);
    throw error;
  }
}

/** The answer of a file that was saved with this key. */
async function findSaved(db: Pick<Tx, 'hrEmployeeImport'>, companyId: string, key: string, checksum: string): Promise<SavedImportDto | null> {
  const stored = await db.hrEmployeeImport.findUnique({ where: { companyId_key: { companyId, key } } });
  if (!stored) return null;
  if (stored.checksum !== checksum) throw keyUsed();
  const { people, departments, firstCode, lastCode } = stored;
  return { people, departments, firstCode, lastCode };
}

async function loadCompany(db: Tx, who: Who, checksum: string): Promise<Company> {
  const { companyId, mayPrivate } = who;
  const [today, people, shops, departments, saved] = await Promise.all([
    companyToday(db, companyId),
    db.employee.findMany({ where: { companyId }, orderBy: { id: 'asc' }, select: { id: true, employeeCode: true, name: true, phone: true, joiningDate: true, exitDate: true, status: true, isActive: true } }),
    shopsFor(db, who),
    db.department.findMany({ where: { companyId }, orderBy: { id: 'asc' }, select: { id: true, name: true, isActive: true } }),
    db.hrEmployeeImport.findFirst({ where: { companyId, checksum }, select: { id: true } }),
  ]);
  return { today, mayPrivate, canNumber: !!who.user.shopId || shops.length > 0, people, shops, departments, wasSaved: !!saved };
}

/** The active shops. A role that is kept to some shops puts nobody into another one. */
async function shopsFor(db: Pick<Tx, 'shop'>, { user, companyId }: Who): Promise<Company['shops']> {
  const mine = isShopScopedRole(user.role) ? new Set(accessibleShopIds(user)) : null;
  const shops = await db.shop.findMany({ where: { companyId, isActive: true }, orderBy: [{ shopName: 'asc' }, { id: 'asc' }], select: { id: true, shopName: true } });
  return shops.map(({ id, shopName }) => ({ id, name: shopName, isOpen: !mine || mine.has(id) }));
}

/** The ids of the new departments, by name. */
async function addDepartments(tx: Tx, { user, companyId }: Who, names: string[]): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  for (const name of names) {
    const { id } = await tx.department.create({ data: { companyId, name, createdById: user.id }, select: { id: true } });
    await recordHrChange(tx, user, { action: 'DEPARTMENT_ADDED', changes: [about('department', name)], reason: FROM_A_FILE });
    ids.set(same(name), id);
  }
  return ids;
}

/** Everything of the record that does not depend on somebody or something else in the file. */
const recordOf = ({ numbers: _numbers, manager: _manager, department: _department, employeeCode: _code, ...person }: NewPerson) =>
  ({ ...person, exitDate: null, status: 'ACTIVE' as const, isActive: true, payType: 'MONTHLY' as const });

/** The numbers as they are stored, and as the history shows them. */
function sealedNumbers(owner: { companyId: string; employeeId: string }, numbers: NewPerson['numbers']): { sealed: ReturnType<typeof sealedNumber>[]; shown: HrChange[] } {
  const sealed = secretFields.flatMap((field) => (numbers[field] ? [{ field, row: sealedNumber(owner, SECRET_FIELDS[field], numbers[field]) }] : []));
  const shown = sealed.map(({ field, row }: { field: SecretField; row: { hint: string } }) => ({ field, from: null, to: shownNumber(field, row.hint) }));
  return { sealed: sealed.map(({ row }) => row), shown };
}

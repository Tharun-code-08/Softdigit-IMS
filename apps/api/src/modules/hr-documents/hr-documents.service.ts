import { HttpException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditAction, type HrDocument, type HrDocumentFile, type HrDocumentKind, type HrDocumentType, type Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { isPayHiddenFrom } from '../../common/auth/hidden-pay';
import { HrOffice, type HrRules } from '../../common/auth/hr-office.service';
import { addMonthsClamped } from '../../common/plans/billing-quote';
import { onStoreOf, readStored, removeFile } from '../../common/private-files/file-turns';
import { openFile, sealFile } from '../../common/private-files/private-file';
import { ClamavScannerService } from '../../common/scanning/clamav-scanner.service';
import { StorageService } from '../../common/storage/storage.service';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { companyToday } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { changedFields, recordHrChange, type DocumentAction } from '../employees/hr-history';
import { noEmployee } from '../hr-job/job-refusals';
import { assertUnchanged } from '../hr-setup/changed-meanwhile';
import { formatDay, parseDay } from '../payroll/pay-lines';
import { chooseFile, CONTENT_TYPES, documentKeyName, downloadName, keptOf, typeOf } from './document-file';
import { coverAadhaar, documentNotRead, documentNotStored, documentsHidden, noDocument, ownDocuments, tooManyDocuments } from './document-refusals';
import type { AddDocumentDto, ChangeDocumentDto, DeleteDocumentDto, DocumentDto } from './documents.dto';

type Tx = Prisma.TransactionClient;
type Who = { companyId: string; employeeId: string };
type StoredFile = Pick<HrDocumentFile, 'id' | 'companyId' | 'storageKey'>;
export type OpenedDocument = { content: Buffer; contentType: string; name: string };

/** For one person. Deleted ones do not count. */
const MOST = 50;

/** Documents of employees. The files lie encrypted in the store of the server; no address leads to one but `open`. */
@Injectable()
export class HrDocumentsService {
  private readonly logger = new Logger(HrDocumentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly scanner: ClamavScannerService,
    private readonly audit: AuditService,
    private readonly hrOffice: HrOffice,
    private readonly config: ConfigService,
  ) {}

  /** Newest first, deleted ones last. */
  async list(user: RequestUser, employeeId: string): Promise<DocumentDto[]> {
    const who = { companyId: requireCompanyId(user), employeeId };
    await assertSees(this.prisma, user, who);
    const rows = await this.prisma.hrDocument.findMany({ where: who, orderBy: [{ addedAt: 'desc' }, { id: 'desc' }] });
    return this.shown([...rows.filter(({ deletedAt }) => !deletedAt), ...rows.filter(({ deletedAt }) => deletedAt)]);
  }

  /**
   * The row of the file before the file, and the document after it. When this breaks off, that row stays without a document,
   * and the daily job deletes both: nobody can tell here whether the last step was done.
   */
  async add(user: RequestUser, employeeId: string, file: Buffer | undefined, { kind, title = null, endsOn, aadhaarCovered = false, key }: AddDocumentDto): Promise<DocumentDto> {
    const who = { companyId: requireCompanyId(user), employeeId };
    const rules = await this.hrOffice.rulesFor(user);
    await assertMayChange(this.prisma, user, rules, who);
    const isThere = (db: Pick<Tx, 'hrDocument'>) => db.hrDocument.findUnique({ where: { employeeId_key: { employeeId, key } } });
    const sentBefore = await isThere(this.prisma);
    if (sentBefore) return this.oneShown(sentBefore);
    if (!file) throw chooseFile();
    if (kind === 'ID_PROOF' && !aadhaarCovered) throw coverAadhaar();
    await assertRoom(this.prisma, who);
    const type = typeOf(file);
    await this.scanner.scan(file, 'A document of an employee');
    const content = await keptOf(file, type).catch((error: unknown) => { throw this.orNotStored(error); });

    const stored = await this.store(who.companyId, content);
    const { document, isNew } = await this.prisma.$transaction(async (tx) => {
      await lockPerson(tx, who);
      await assertMayChange(tx, user, rules, who);
      // The same one sent twice at the same moment: the other was faster.
      const first = await isThere(tx);
      if (first) return { document: first, isNew: false };
      await assertRoom(tx, who);
      const added = await tx.hrDocument.create({ data: {
        ...who, key, kind, title, endsOn: dayOrNone(endsOn), type, sizeBytes: content.length, aadhaarCovered, addedById: user.id, addedAt: new Date(),
      } });
      await tx.hrDocumentFile.update({ where: { id: stored.id }, data: { documentId: added.id } });
      await recordDocument(tx, user, 'DOCUMENT_ADDED', added);
      return { document: added, isNew: true };
    }).catch(async (error: unknown) => {
      // Refused, so for certain nothing was saved.
      if (error instanceof HttpException) await this.removeNow(stored);
      throw this.orNotStored(error);
    });
    if (isNew) await this.log(user, AuditAction.CREATE, document);
    else await this.removeNow(stored);
    return this.oneShown(document);
  }

  async change(user: RequestUser, employeeId: string, documentId: string, { version, title, endsOn }: ChangeDocumentDto): Promise<DocumentDto> {
    const { document, fields } = await this.write(user, employeeId, documentId, async (tx, old) => {
      await assertUnchanged(tx, version, lastChangeOf(old));
      if (old.deletedAt) throw noDocument();
      const next = { title: title === undefined ? old.title : title, endsOn: endsOn === undefined ? old.endsOn : dayOrNone(endsOn) };
      const changed = changedFields<typeof next>(old, next, ['title', 'endsOn']).map(({ field }) => field);
      if (!changed.length) return { document: old, fields: changed };
      return { document: await tx.hrDocument.update({ where: { id: old.id }, data: { ...next, version: { increment: 1 }, changedById: user.id, changedAt: new Date() } }), fields: changed };
    });
    if (fields.length) await this.log(user, AuditAction.UPDATE, document, { changedFields: fields });
    return this.oneShown(document);
  }

  /** Hidden from everybody at once. The row stays: what it was, and who deleted it, when and why. */
  async delete(user: RequestUser, employeeId: string, documentId: string, { version, reason }: DeleteDocumentDto): Promise<DocumentDto> {
    const now = new Date();
    const { document, isNew, file } = await this.write(user, employeeId, documentId, async (tx, old) => {
      // Pressed twice, or by two people: it is gone, as asked.
      if (old.deletedAt) return { document: old, isNew: false };
      await assertUnchanged(tx, version, lastChangeOf(old));
      const goesAt = await this.fileGoesAt(tx, old, now);
      const deleted = await tx.hrDocument.update({ where: { id: old.id }, data: { title: null, version: { increment: 1 }, deletedById: user.id, deletedAt: now, deleteReason: reason } });
      const [itsFile] = await tx.hrDocumentFile.updateManyAndReturn({ where: { documentId: old.id }, data: { goesAt } });
      await recordDocument(tx, user, 'DOCUMENT_DELETED', deleted, reason);
      return { document: deleted, isNew: true, file: goesAt > now ? undefined : itsFile };
    });
    if (isNew) await this.log(user, AuditAction.DELETE, document);
    if (file) await this.removeNow(file);
    return this.oneShown(document);
  }

  /** The line in the history before the file leaves the server. Without the line there is no file. */
  async open(user: RequestUser, employeeId: string, documentId: string): Promise<OpenedDocument> {
    const who = { companyId: requireCompanyId(user), employeeId };
    await assertSees(this.prisma, user, who);
    const document = await this.prisma.hrDocument.findFirst({ where: { id: documentId, ...who, deletedAt: null }, include: { file: true } });
    if (!document) throw noDocument();
    const content = await this.read(document);
    await this.prisma.$transaction((tx) => recordDocument(tx, user, 'DOCUMENT_OPENED', document));
    await this.audit.logRequired({ companyId: who.companyId, userId: user.id, action: AuditAction.SECRET_ACCESSED, ...ofDocument(document) });
    return { content, contentType: CONTENT_TYPES[document.type], name: downloadName(document.kind, document.type) };
  }

  /** The file before its row, so nothing is forgotten when it cannot be deleted now. Safe to do twice, also at the same moment. */
  async remove({ id, companyId, storageKey }: StoredFile): Promise<void> {
    await removeFile(this.storage, companyId, storageKey);
    await this.prisma.hrDocumentFile.deleteMany({ where: { id } });
  }

  /** `work` runs with the person locked, so changes come one after the other. */
  private async write<T>(user: RequestUser, employeeId: string, documentId: string, work: (tx: Tx, document: HrDocument) => Promise<T>): Promise<T> {
    const who = { companyId: requireCompanyId(user), employeeId };
    const rules = await this.hrOffice.rulesFor(user);
    return this.prisma.$transaction(async (tx) => {
      await lockPerson(tx, who);
      await assertMayChange(tx, user, rules, who);
      const document = await tx.hrDocument.findFirst({ where: { id: documentId, ...who } });
      if (!document) throw noDocument();
      return work(tx, document);
    });
  }

  /** At once, and from the day in the settings on one year after the document was added. */
  private async fileGoesAt(tx: Tx, { companyId, addedAt }: HrDocument, now: Date): Promise<Date> {
    const keptFrom = String(this.config.get('HR_KEEP_ONE_YEAR_FROM') || '2027-05-13');
    const yearAfter = addMonthsClamped(addedAt, 12);
    return formatDay(await companyToday(tx, companyId, now)) >= keptFrom && yearAfter > now ? yearAfter : now;
  }

  private async store(companyId: string, content: Buffer): Promise<StoredFile> {
    const id = randomUUID();
    const storageKey = `tenant-${companyId}/hr-documents/${id}`;
    try {
      const { file, key } = sealFile({ companyId, name: documentKeyName(id) }, content);
      const row = await this.prisma.hrDocumentFile.create({ data: { id, companyId, createdAt: new Date(), storageKey, ...key } });
      await onStoreOf(companyId, () => this.storage.writeBuffer(storageKey, file, { companyId, contentType: 'application/octet-stream' }));
      return row;
    } catch (error) {
      if (!isFull(error)) throw this.notStored(error);
      // The space of the company is used up, and the page says so. Nothing was written.
      await this.removeNow({ id, companyId, storageKey });
      throw error;
    }
  }

  private async read({ id, companyId, file }: { id: string; companyId: string; file: HrDocumentFile | null }): Promise<Buffer> {
    try {
      if (!file) throw new Error('It has no file');
      return openFile({ companyId, name: documentKeyName(file.id) }, await readStored(this.storage, file.storageKey), file);
    } catch (error) {
      this.logger.error(`Document ${id} was not read`, error instanceof Error ? error.stack : String(error));
      throw documentNotRead();
    }
  }

  /** What cannot be removed now is removed by the daily job. */
  private async removeNow(file: StoredFile): Promise<void> {
    await this.remove(file).catch((error: unknown) => this.logger.warn(`The file ${file.id} of a document is left to the daily job: ${error instanceof Error ? error.message : String(error)}`));
  }

  /** A refusal as it is. Anything else is a fault of the server, and the page may try again with the same key. */
  private orNotStored(error: unknown): HttpException {
    return error instanceof HttpException ? error : this.notStored(error);
  }

  private notStored(error: unknown): HttpException {
    this.logger.error('A document was not stored', error instanceof Error ? error.stack : String(error));
    return documentNotStored();
  }

  private log(user: RequestUser, action: AuditAction, document: HrDocument, newValues?: { changedFields: string[] }): Promise<void> {
    return this.audit.logTenant(user, { action, ...ofDocument(document), newValues });
  }

  private async oneShown(document: HrDocument): Promise<DocumentDto> {
    return (await this.shown([document]))[0];
  }

  private async shown(documents: HrDocument[]): Promise<DocumentDto[]> {
    const ids = new Set(documents.flatMap(({ addedById, deletedById }) => [addedById, deletedById].filter((id) => id !== null)));
    const users = new Map((await this.prisma.user.findMany({ where: { id: { in: [...ids] } }, select: { id: true, name: true } })).map(({ id, name }) => [id, name]));
    const nameOf = (id: string | null) => id && (users.get(id) ?? 'A former user');
    return documents.map(({ id, version, kind, title, endsOn, type, sizeBytes, addedById, addedAt, deletedById, deletedAt, deleteReason }) => ({
      id, version, kind, title, endsOn: endsOn && formatDay(endsOn), type, size: sizeBytes, addedBy: nameOf(addedById), addedAt: addedAt.toISOString(),
      deleted: deletedAt && { by: nameOf(deletedById), at: deletedAt.toISOString(), reason: deleteReason ?? '' },
    }));
  }
}

type PersonDb = Pick<Tx, 'employee'>;
const personOf = (db: PersonDb, { companyId, employeeId }: Who) => db.employee.findFirst({ where: { id: employeeId, companyId }, select: { id: true, userId: true, payHiddenAt: true } });

/** A contract or a letter names the pay, so of somebody whose pay is hidden only the Owner sees that there is any document. */
async function assertSees(db: PersonDb, user: RequestUser, who: Who) {
  const person = await personOf(db, who);
  if (!person) throw noEmployee();
  if (isPayHiddenFrom(user, person)) throw documentsHidden();
  return person;
}

async function assertMayChange(db: PersonDb, user: RequestUser, rules: HrRules, who: Who): Promise<void> {
  rules.assertMayChangePeople();
  if (rules.isOwn(await assertSees(db, user, who))) throw ownDocuments();
}

async function assertRoom(db: Pick<Tx, 'hrDocument'>, who: Who): Promise<void> {
  if ((await db.hrDocument.count({ where: { ...who, deletedAt: null } })) >= MOST) throw tooManyDocuments(MOST);
}

const lockPerson = (tx: Tx, { companyId, employeeId }: Who) => tx.$queryRaw`SELECT id FROM employees WHERE id = ${employeeId}::uuid AND company_id = ${companyId}::uuid FOR UPDATE`;

const isFull = (error: unknown) => error instanceof HttpException && error.getStatus() === 429;
const dayOrNone = (day: string | null | undefined) => (day ? parseDay(day) : null);

const lastChangeOf = ({ version, addedById, addedAt, changedById, changedAt, deletedById, deletedAt }: HrDocument) => {
  if (deletedAt) return { version, changedById: deletedById, changedAt: deletedAt };
  return changedAt ? { version, changedById, changedAt } : { version, changedById: addedById, changedAt: addedAt };
};

/** Names what it was, never its title: the history is kept when the title is emptied. */
const recordDocument = (tx: Tx, user: RequestUser, action: DocumentAction, { employeeId, kind }: { employeeId: string; kind: HrDocumentKind }, reason?: string) =>
  recordHrChange(tx, user, { action, employeeId, changes: [{ field: 'document', to: kind }], reason });

/** Not whose it is, nor what: more people read the general log than may know that. */
const ofDocument = ({ id }: { id: string }) => ({ entityType: 'EMPLOYEE_DOCUMENT', entityId: id });

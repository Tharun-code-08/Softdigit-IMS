import { randomUUID } from 'crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { HttpException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { BillingCycle, type HrDocumentKind, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import sharp from 'sharp';
import { HrOffice } from '../src/common/auth/hr-office.service';
import { JobUsageContext } from '../src/common/observability/job-usage-context';
import { TenantStorageService } from '../src/common/observability/tenant-storage.service';
import { TenantUsageService } from '../src/common/observability/tenant-usage.service';
import { openFile } from '../src/common/private-files/private-file';
import { ClamavScannerService } from '../src/common/scanning/clamav-scanner.service';
import { LocalStorageProvider } from '../src/common/storage/local-storage.provider';
import { StorageProviderFactory } from '../src/common/storage/storage-provider.factory';
import { StorageService } from '../src/common/storage/storage.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { RequestUser } from '../src/common/types/request-user';
import type { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { AuditService } from '../src/modules/audit/audit.service';
import { HrHistoryService } from '../src/modules/employees/hr-history.service';
import { DocumentCleanupProcessor } from '../src/modules/hr-documents/document-cleanup.jobs';
import { DocumentCleanupService } from '../src/modules/hr-documents/document-cleanup.service';
import { documentKeyName, MAX_DOCUMENT_BYTES } from '../src/modules/hr-documents/document-file';
import type { AddDocumentDto, ChangeDocumentDto, DocumentDto } from '../src/modules/hr-documents/documents.dto';
import { HrDocumentsService } from '../src/modules/hr-documents/hr-documents.service';
import { keyringFromEnv } from '../src/modules/secret-vault/vault-crypto';
import { rewrapStaleSecrets, secretsByKey } from '../src/modules/secret-vault/vault-rotation';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';

/** Noon in India on Thursday, 24 December 2026, unless a test says otherwise. */
const NOON = '2026-12-24T06:30:00.000Z';
const HOUR = 3600_000;
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF');

/** Documents of employees on a real database with a real folder of files (no Redis, no HTTP); everybody sees only their own company's rows. */
(process.env.DATABASE_URL ? describe : describe.skip)('Documents of employees (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  let storage: StorageService;
  let audit: AuditService;
  let documents: HrDocumentsService;
  let cleanup: DocumentCleanupService;
  let history: HrHistoryService;
  let roles: Record<string, string>;
  let jpeg: Buffer;
  let png: Buffer;
  /** Companies with the switch hr-office. */
  const withHrRole = new Set<string>();
  const uploads = mkdtempSync(join(tmpdir(), 'hr-documents-'));
  const vaultKey = (byte: number) => `hd${byte}:${Buffer.alloc(32, byte).toString('base64')}`;
  const savedKeys = { keys: process.env.SECRET_VAULT_KEYS, active: process.env.SECRET_VAULT_ACTIVE_KEY };
  const companies: string[] = [];
  const users: string[] = [];
  let seq = 0;
  jest.setTimeout(120_000);

  type Company = { companyId: string; owner: RequestUser; hr: RequestUser; asha: string; bala: string };

  async function account(name: string, role: RoleName, companyId: string): Promise<string> {
    const { id } = await prisma.user.create({ data: { name, email: `hd-${tag.toLowerCase()}-u${++seq}@e2e.local`, passwordHash: 'x', roleId: roles[role] } });
    users.push(id);
    await prisma.companyMembership.create({ data: { userId: id, companyId, roleId: roles[role] } });
    return id;
  }
  const hire = async (companyId: string, name: string, more: { userId?: string; payHiddenAt?: Date } = {}) => (await prisma.employee.create({ data: { companyId, name, employeeCode: `E${++seq}`, ...more } })).id;

  /** The Owner Suganya, Meena who works for HR, and two employees. */
  async function company({ hrRole = true, timeZone }: { hrRole?: boolean; timeZone?: string } = {}): Promise<Company> {
    const n = ++seq;
    const { id: companyId } = await prisma.company.create({ data: { companyCode: `HD${tag}${n}`, companyName: `Documents ${tag} ${n}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY } });
    companies.push(companyId);
    if (hrRole) withHrRole.add(companyId);
    if (timeZone) await prisma.tenantRegionalSettings.create({ data: { companyId, timeZone } });
    const permissions = ['employee:read', 'employee:write', 'employee:private'];
    const [suganya, meena] = [await account('Suganya', RoleName.OWNER, companyId), await account('Meena', RoleName.SALES, companyId)];
    return {
      companyId, asha: await hire(companyId, 'Asha'), bala: await hire(companyId, 'Bala'),
      owner: { id: suganya, email: 'owner@e2e.local', role: RoleName.OWNER, shopId: null, companyId, tenantShopIds: [], permissions },
      hr: { id: meena, email: 'hr@e2e.local', role: RoleName.SALES, isHr: true, shopId: null, companyId, tenantShopIds: [], permissions },
    };
  }

  /** Runs a call as over HTTP: inside the company, never above it. The clock goes on a little, for the order of the lists. */
  const as = <T>(user: RequestUser, work: () => Promise<T>) => {
    jest.setSystemTime(Date.now() + 1000);
    return TenantContext.run({ companyId: user.companyId!, inRLSTx: false, systemAccess: false }, async () => await work());
  };
  type Added = Partial<AddDocumentDto> & { file?: Buffer | null; by?: HrDocumentsService };
  const add = (user: RequestUser, employeeId: string, { file = PDF, by = documents, ...more }: Added = {}) => as(user, () => by.add(user, employeeId, file ?? undefined, { kind: 'CONTRACT', key: randomUUID(), ...more }));
  const list = (user: RequestUser, employeeId: string) => as(user, () => documents.list(user, employeeId));
  const open = (user: RequestUser, employeeId: string, id: string, by = documents) => as(user, () => by.open(user, employeeId, id));
  const change = (user: RequestUser, employeeId: string, id: string, dto: ChangeDocumentDto) => as(user, () => documents.change(user, employeeId, id, dto));
  const remove = (user: RequestUser, employeeId: string, id: string, version?: number, by = documents) => as(user, () => by.delete(user, employeeId, id, { reason: 'It belonged to somebody else', version }));

  /** The files in the store. */
  const filesOf = ({ companyId }: Company) => {
    const folder = join(uploads, `tenant-${companyId}`, 'hr-documents');
    return existsSync(folder) ? readdirSync(folder) : [];
  };
  const fileRows = ({ companyId }: Company) => prisma.hrDocumentFile.findMany({ where: { companyId }, orderBy: { createdAt: 'asc' } });
  /** Beside the meter for the jobs of a company, which refuses work when the plan has ended. */
  const night = (now?: Date) => JobUsageContext.run({ run: async () => { throw new Error('Active subscription required'); } }, () =>
    TenantContext.exit(() => (now ? TenantContext.runWithSystemAccess(() => cleanup.run(now)) : new DocumentCleanupProcessor(cleanup).process())));
  /** The HR history of a company for one person, oldest first: "DOCUMENT_DELETED: CONTRACT (why)" */
  const story = async (user: RequestUser, employeeId: string) => (await as(user, () => history.list(user, { employeeId, take: 100 }))).data.reverse()
    .map(({ action, changes, reason, by }) => `${by} ${action}: ${changes.map(({ to }) => to).join(', ')}${reason ? ` (${reason})` : ''}`);

  /** Status with the code and the named field of a refusal, or 'done'. */
  const refusal = (work: Promise<unknown>) => work.then(() => 'done', (error: HttpException) => {
    if (!error.getStatus) throw error;
    const { code, details } = error.getResponse() as { code?: string; details?: { field?: string } };
    return [error.getStatus(), code, details?.field].filter(Boolean).join(' ');
  });
  const message = (work: Promise<unknown>) => work.then(() => 'done', (error: Error) => error.message);
  /** Only the clock: the database driver needs its timers. */
  const at = (instant: string | number) => jest.useFakeTimers({ now: new Date(instant), doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
  /** The same service with a store or a database that fails. */
  const failing = (parts: { storage?: object; prisma?: object }) => {
    const over = <T extends object>(real: T, own?: object): T => (own ? new Proxy(real, { get: (target, name) => { const value = Reflect.get(name in own ? own : target, name); return typeof value === 'function' ? value.bind(name in own ? own : target) : value; } }) : real);
    return new HrDocumentsService(over(prisma, parts.prisma), over(storage, parts.storage), new ClamavScannerService(config), audit, office, config);
  };
  let config: ConfigService;
  let office: HrOffice;

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    roles = Object.fromEntries((await prisma.role.findMany()).map((role) => [role.name, role.id]));
    audit = new AuditService(prisma);
    config = { get: (key: string, otherwise?: string) => (key === 'UPLOAD_STORAGE_DIR' ? uploads : otherwise) } as unknown as ConfigService;
    storage = new StorageService(new StorageProviderFactory(config, new LocalStorageProvider(config), {} as never, {} as never), new TenantStorageService(prisma, new TenantUsageService(prisma, config, audit), audit));
    office = new HrOffice({ isEnabled: async (companyId: string) => withHrRole.has(companyId) } as unknown as FeatureFlagsService);
    documents = new HrDocumentsService(prisma, storage, new ClamavScannerService(config), audit, office, config);
    cleanup = new DocumentCleanupService(prisma, documents);
    history = new HrHistoryService(prisma, office);
    const picture = () => sharp({ create: { width: 60, height: 40, channels: 3, background: '#804020' } });
    jpeg = await picture().jpeg().withExif({ IFD0: { Make: 'SecretCamera' } }).withMetadata({ orientation: 6 }).toBuffer();
    png = await picture().png().withExif({ IFD0: { Make: 'SecretCamera' } }).toBuffer();
  });
  beforeEach(() => {
    at(NOON);
    process.env.SECRET_VAULT_KEYS = vaultKey(1);
    delete process.env.SECRET_VAULT_ACTIVE_KEY;
  });
  afterEach(() => { jest.useRealTimers(); });
  afterAll(async () => {
    for (const [name, value] of [['SECRET_VAULT_KEYS', savedKeys.keys], ['SECRET_VAULT_ACTIVE_KEY', savedKeys.active]] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    rmSync(uploads, { recursive: true, force: true });
    if (!prisma) return;
    await prisma.companyMembership.deleteMany({ where: { companyId: { in: companies } } });
    for (let i = 0; i < companies.length; i += 4) await deleteTestCompanies(prisma, companies.slice(i, i + 4));
    await prisma.$disconnect();
  });

  describe('company separation', () => {
    it('nobody and no document of another company can be used, and it is answered like an unknown id', async () => {
      const [a, b] = [await company(), await company()];
      const [mine, theirs] = [await add(a.owner, a.asha), await add(b.owner, b.asha)];
      for (const employeeId of [b.asha, randomUUID()]) {
        expect(await refusal(list(a.owner, employeeId))).toBe('404 NOT_FOUND');
        expect(await refusal(add(a.owner, employeeId))).toBe('404 NOT_FOUND');
        expect(await refusal(open(a.owner, employeeId, theirs.id))).toBe('404 NOT_FOUND');
        expect(await refusal(change(a.owner, employeeId, theirs.id, { title: 'x' }))).toBe('404 NOT_FOUND');
        expect(await refusal(remove(a.owner, employeeId, theirs.id))).toBe('404 NOT_FOUND');
      }
      // Under somebody of the own company, too: one of another company, and one of a colleague.
      for (const [employeeId, id] of [[a.asha, theirs.id], [a.bala, mine.id], [a.asha, randomUUID()]]) {
        expect(await refusal(open(a.owner, employeeId, id))).toBe('404 NOT_FOUND');
        expect(await refusal(change(a.owner, employeeId, id, { title: 'x' }))).toBe('404 NOT_FOUND');
        expect(await refusal(remove(a.owner, employeeId, id))).toBe('404 NOT_FOUND');
      }
      expect(await list(b.owner, b.asha)).toEqual([theirs]);
    });

    it('the database hides and refuses the rows itself', async () => {
      const [a, b] = [await company(), await company()];
      const { id } = await add(b.owner, b.asha);
      const counts = (of: Company) => as(of.owner, () => Promise.all([prisma.hrDocument.count(), prisma.hrDocumentFile.count()]));
      expect(await counts(b)).toEqual([1, 1]);
      expect(await counts(a)).toEqual([0, 0]);
      const [document, file] = [await prisma.hrDocument.findUniqueOrThrow({ where: { id } }), (await fileRows(b))[0]];
      await expect(as(a.owner, () => prisma.hrDocument.create({ data: { ...document, id: randomUUID(), key: randomUUID() } }))).rejects.toThrow(/row-level security/);
      await expect(as(a.owner, () => prisma.hrDocumentFile.create({ data: { ...file, id: randomUUID(), documentId: null } }))).rejects.toThrow(/row-level security/);
    });

    it('one key is a document of each person, so an answer never tells that it is used elsewhere', async () => {
      const [a, b] = [await company(), await company()];
      const key = randomUUID();
      const ids = [(await add(a.owner, a.asha, { key })).id, (await add(a.owner, a.bala, { key })).id, (await add(b.owner, b.asha, { key })).id];
      expect(new Set(ids).size).toBe(3);
    });
  });

  describe('adding one', () => {
    it('a picture is drawn again without what the camera wrote, and lies encrypted in the private store', async () => {
      const own = await company();
      const [photo, scan] = [await add(own.hr, own.asha, { file: jpeg, kind: 'BANK_PROOF', title: 'Passbook' }), await add(own.hr, own.asha, { file: png, kind: 'OTHER' })];
      expect(photo).toEqual({ id: expect.any(String), version: 1, kind: 'BANK_PROOF', title: 'Passbook', endsOn: null, type: 'JPEG', size: expect.any(Number), addedBy: 'Meena', addedAt: '2026-12-24T06:30:01.000Z', deleted: null });
      expect(scan).toMatchObject({ type: 'PNG', title: null });
      const rows = await fileRows(own);
      expect(rows.map(({ id }) => id).sort()).toEqual(filesOf(own).sort());
      for (const [row, document, format, size] of [[rows[0], photo, 'jpeg', { width: 40, height: 60 }], [rows[1], scan, 'png', { width: 60, height: 40 }]] as const) {
        expect(row).toMatchObject({ companyId: own.companyId, documentId: document.id, goesAt: null, storageKey: `tenant-${own.companyId}/hr-documents/${row.id}`, kekId: 'hd1' });
        const file = readFileSync(join(uploads, row.storageKey));
        expect(file.toString('latin1')).not.toMatch(/JFIF|PNG|Secret|Exif/);
        const kept = openFile({ companyId: own.companyId, name: documentKeyName(row.id) }, file, row);
        expect(kept).toHaveLength(document.size);
        expect(await sharp(kept).metadata()).toMatchObject({ format, ...size });
        expect(kept.toString('latin1')).not.toMatch(/Secret/);
      }
    });

    it('a PDF is kept as it came, and is listed newest first', async () => {
      const own = await company();
      const first = await add(own.owner, own.asha, { kind: 'CONTRACT', title: 'Training contract', endsOn: '2025-02-28' });
      const second = await add(own.hr, own.asha, { kind: 'NOTICE_SIGNED' });
      expect(first).toMatchObject({ type: 'PDF', size: PDF.length, endsOn: '2025-02-28', addedBy: 'Suganya' });
      expect(await list(own.hr, own.asha)).toEqual([second, first]);
      expect(await list(own.hr, own.bala)).toEqual([]);
      expect((await open(own.hr, own.asha, first.id)).content).toEqual(PDF);
    });

    it('the same key again gives the document that is there, also two at once on two servers', async () => {
      const own = await company();
      const key = randomUUID();
      const first = await add(own.hr, own.asha, { key, title: 'One' });
      expect(await add(own.hr, own.asha, { key, title: 'Two', file: Buffer.from('nonsense') })).toEqual(first);
      const again = randomUUID();
      const answers = await Promise.all(Array.from({ length: 6 }, (_, n) => add(own.hr, own.bala, { key: again, by: n % 2 ? failing({}) : documents })));
      expect(new Set(answers.map(({ id }) => id)).size).toBe(1);
      expect(await prisma.hrDocument.count({ where: { companyId: own.companyId } })).toBe(2);
      expect((await fileRows(own)).map(({ id }) => id).sort()).toEqual(filesOf(own).sort());
      expect(filesOf(own)).toHaveLength(2);
      expect(await story(own.hr, own.bala)).toEqual(['Meena DOCUMENT_ADDED: CONTRACT']);
    });

    it('refuses what is no PDF, JPEG or PNG that can be read, by the content and not by the name', async () => {
      const own = await company();
      const huge = await sharp({ create: { width: 5001, height: 5000, channels: 3, background: '#fff' } }).png().toBuffer();
      for (const [file, words] of [
        [null, 'Choose a PDF, JPEG or PNG file.'], [Buffer.alloc(0), 'Choose a PDF, JPEG or PNG file.'], [Buffer.from('PK\u0003\u0004 a spreadsheet'), 'Choose a PDF, JPEG or PNG file.'],
        [Buffer.from('<html><script>'), 'Choose a PDF, JPEG or PNG file.'], [Buffer.concat([Buffer.from(' '), PDF]), 'Choose a PDF, JPEG or PNG file.'],
        [jpeg.subarray(0, 200), 'This picture is damaged. Choose another file.'], [png.subarray(0, 60), 'This picture is damaged. Choose another file.'],
        [huge, 'This picture has more than 25 megapixels. Choose a smaller one.'],
        [Buffer.from('%PDF-1.7\ntrailer<</Root 1 0 R/Encrypt 5 0 R>>'), 'This PDF is protected with a password. Save it without one and choose it again.'],
        [Buffer.from('%PDF-1.4\ntrailer << /Encrypt\n<< /Filter /Standard >> >>'), 'This PDF is protected with a password. Save it without one and choose it again.'],
      ] as const) {
        expect(await refusal(add(own.hr, own.asha, { file }))).toBe('400 BAD_DOCUMENT file');
        expect(await message(add(own.hr, own.asha, { file }))).toBe(words);
      }
      expect([await fileRows(own), filesOf(own), await list(own.hr, own.asha)]).toEqual([[], [], []]);
      // The word alone is no password.
      expect(await refusal(add(own.hr, own.asha, { file: Buffer.concat([PDF, Buffer.from(' /EncryptMetadata false')]) }))).toBe('done');
    });

    it('an ID proof only with the tick, which is kept with who and when', async () => {
      const own = await company();
      for (const aadhaarCovered of [undefined, false]) expect(await refusal(add(own.hr, own.asha, { kind: 'ID_PROOF', aadhaarCovered }))).toBe('400 COVER_AADHAAR aadhaarCovered');
      const { id } = await add(own.hr, own.asha, { kind: 'ID_PROOF', aadhaarCovered: true });
      expect(await prisma.hrDocument.findUniqueOrThrow({ where: { id } })).toMatchObject({ aadhaarCovered: true, addedById: own.hr.id, addedAt: expect.any(Date) });
      expect(await prisma.hrDocument.findUniqueOrThrow({ where: { id: (await add(own.hr, own.asha)).id } })).toMatchObject({ aadhaarCovered: false });
    });

    it('at most 50 for a person; a deleted one makes room', async () => {
      const own = await company();
      await prisma.hrDocument.createMany({ data: Array.from({ length: 49 }, () => ({ companyId: own.companyId, employeeId: own.asha, key: randomUUID(), kind: 'OTHER' as const, type: 'PDF' as const, sizeBytes: 1, aadhaarCovered: false, addedAt: new Date() })) });
      const answers = await Promise.all([1, 2, 3].map(() => refusal(add(own.hr, own.asha))));
      expect(answers.sort()).toEqual(['400 TOO_MANY_DOCUMENTS', '400 TOO_MANY_DOCUMENTS', 'done']);
      expect(filesOf(own)).toHaveLength(1);
      expect(await fileRows(own)).toHaveLength(1);
      expect(await refusal(add(own.hr, own.bala))).toBe('done');
      await remove(own.hr, own.asha, (await list(own.hr, own.asha))[0].id);
      expect(await refusal(add(own.hr, own.asha))).toBe('done');
    });

    it('a full store is said as it is, and leaves nothing behind', async () => {
      const own = await company();
      const settings = { 'tenant-quota-overrides-v1': { storage_bytes: { limit: 100, period: 'lifetime', mode: 'hard' } }, 'storage-ledger-backfill-v1': { state: 'COMPLETE' } };
      for (const [name, value] of Object.entries(settings)) {
        await prisma.companySetting.upsert({ where: { companyId_key: { companyId: own.companyId, key: name } }, create: { companyId: own.companyId, key: name, value: JSON.stringify(value) }, update: { value: JSON.stringify(value) } });
      }
      const key = randomUUID();
      const large = Buffer.concat([PDF, Buffer.alloc(200, 32)]);
      expect(await refusal(add(own.hr, own.asha, { file: large, key }))).toMatch(/^429 TENANT_QUOTA_EXCEEDED/);
      expect([await fileRows(own), filesOf(own), await list(own.hr, own.asha)]).toEqual([[], [], []]);
      await prisma.companySetting.deleteMany({ where: { companyId: own.companyId, key: 'tenant-quota-overrides-v1' } });
      expect(await refusal(add(own.hr, own.asha, { file: large, key }))).toBe('done');
    });

    it('one that breaks off can be sent again with the same key, and what is left goes after a day', async () => {
      const own = await company();
      const key = randomUUID();
      const stops = () => Promise.reject(new Error('server stopped'));
      const writes = (options: { first: boolean }) => ({ writeBuffer: async (...sent: Parameters<StorageService['writeBuffer']>) => { if (options.first) await storage.writeBuffer(...sent); return stops(); } });
      // Before the file, after the file, and at the last step.
      for (const parts of [{ storage: writes({ first: false }) }, { storage: writes({ first: true }) }, { prisma: { $transaction: stops } }]) {
        expect(await refusal(add(own.hr, own.asha, { key, by: failing(parts) }))).toBe('503 DOCUMENT_NOT_STORED');
      }
      delete process.env.SECRET_VAULT_KEYS;
      expect(await refusal(add(own.hr, own.asha, { key }))).toBe('503 DOCUMENT_NOT_STORED');
      process.env.SECRET_VAULT_KEYS = vaultKey(1);
      expect(await list(own.hr, own.asha)).toEqual([]);
      const { id } = await add(own.hr, own.asha, { key });
      const kept = (await fileRows(own)).find(({ documentId }) => documentId === id)!;
      expect([await fileRows(own), filesOf(own)].map((left) => left.length)).toEqual([4, 3]);
      expect((await night()).files).toBe(0);
      at(Date.parse(NOON) + 24.1 * HOUR);
      expect(await night()).toEqual({ files: 3, failed: 0 });
      expect([(await fileRows(own)).map((row) => row.id), filesOf(own)]).toEqual([[kept.id], [kept.id]]);
      expect((await open(own.hr, own.asha, id)).content).toEqual(PDF);
    });

    it('a person who was hidden while the file was on its way gets no document from HR', async () => {
      const own = await company();
      const hides = { writeBuffer: async (...sent: Parameters<StorageService['writeBuffer']>) => {
        await prisma.employee.update({ where: { id: own.asha }, data: { payHiddenAt: new Date() } });
        return storage.writeBuffer(...sent);
      } };
      expect(await refusal(add(own.hr, own.asha, { by: failing({ storage: hides }) }))).toBe('403 PAY_HIDDEN');
      expect([await fileRows(own), filesOf(own), await list(own.owner, own.asha)]).toEqual([[], [], []]);
    });

    it('5 MB at most', () => expect(MAX_DOCUMENT_BYTES).toBe(5_242_880));
  });

  describe('opening one', () => {
    it('is written down each time, and the file is sent under a name that tells nothing about the person', async () => {
      const own = await company();
      const { id } = await add(own.owner, own.asha, { file: jpeg, kind: 'ID_PROOF', aadhaarCovered: true, title: 'Voter ID of Asha' });
      expect(await open(own.hr, own.asha, id)).toMatchObject({ contentType: 'image/jpeg', name: 'id-proof.jpg' });
      await open(own.owner, own.asha, id);
      expect(await story(own.hr, own.asha)).toEqual(['Suganya DOCUMENT_ADDED: ID_PROOF', 'Meena DOCUMENT_OPENED: ID_PROOF', 'Suganya DOCUMENT_OPENED: ID_PROOF']);
    });

    it('without the line in the history, or in the log, there is no file', async () => {
      const own = await company();
      const { id } = await add(own.hr, own.asha);
      const noHistory = failing({ prisma: { $transaction: () => Promise.reject(new Error('history is full')) } });
      await expect(open(own.hr, own.asha, id, noHistory)).rejects.toThrow('history is full');
      const required = jest.spyOn(audit, 'logRequired').mockRejectedValue(new Error('log is full'));
      await expect(open(own.hr, own.asha, id)).rejects.toThrow('log is full');
      required.mockRestore();
    });

    it('a store that does not answer is a fault of the server, and no line says it was opened', async () => {
      const own = await company();
      const { id } = await add(own.hr, own.asha);
      expect(await refusal(open(own.hr, own.asha, id, failing({ storage: { readBuffer: () => Promise.reject(new Error('no access')) } })))).toBe('503 DOCUMENT_NOT_READ');
      // The file of another document in its place does not open either.
      const other = await add(own.hr, own.asha);
      const [mine, others] = await fileRows(own);
      expect(others.documentId).toBe(other.id);
      expect(await refusal(open(own.hr, own.asha, id, failing({ storage: { readBuffer: (key: string) => storage.readBuffer(key === mine.storageKey ? others.storageKey : key) } })))).toBe('503 DOCUMENT_NOT_READ');
      expect((await story(own.hr, own.asha)).filter((line) => line.includes('OPENED'))).toEqual([]);
    });

    it('follows a change of the vault key without being written again', async () => {
      const own = await company();
      const { id } = await add(own.hr, own.asha);
      const [before] = await fileRows(own);
      const file = readFileSync(join(uploads, before.storageKey));
      process.env.SECRET_VAULT_KEYS = `${vaultKey(1)},${vaultKey(2)}`;
      process.env.SECRET_VAULT_ACTIVE_KEY = 'hd2';
      expect((await secretsByKey(prisma)).hd1).toBeGreaterThan(0);
      expect(await rewrapStaleSecrets(prisma, keyringFromEnv(), own.companyId)).toEqual({ rewrapped: 1, changedMeanwhile: 0, failed: [] });
      process.env.SECRET_VAULT_KEYS = vaultKey(2);
      expect(readFileSync(join(uploads, before.storageKey))).toEqual(file);
      expect((await open(own.hr, own.asha, id)).content).toEqual(PDF);
      expect(await prisma.auditLog.findMany({ where: { companyId: own.companyId, action: 'SECRET_REWRAPPED' } })).toMatchObject([{ entityType: 'HrDocumentFile', newValues: { documents: 1, fromKey: 'hd1', toKey: 'hd2' } }]);
    });
  });

  describe('changing the title and the end date', () => {
    it('a field that is not sent stays, and null empties it', async () => {
      const own = await company();
      const { id } = await add(own.owner, own.asha, { title: 'Licence', endsOn: '2027-01-10' });
      expect(await change(own.hr, own.asha, id, { endsOn: '2031-06-30', version: 1 })).toMatchObject({ title: 'Licence', endsOn: '2031-06-30', version: 2, addedBy: 'Suganya' });
      expect(await change(own.hr, own.asha, id, { title: null })).toMatchObject({ title: null, endsOn: '2031-06-30', version: 3 });
      expect(await change(own.hr, own.asha, id, { endsOn: null, title: 'Driving licence' })).toMatchObject({ title: 'Driving licence', endsOn: null, version: 4 });
    });

    it('saved with nothing changed is not a change', async () => {
      const own = await company();
      const added = await add(own.owner, own.asha, { title: 'Licence', endsOn: '2027-01-10' });
      expect(await change(own.hr, own.asha, added.id, { title: 'Licence', endsOn: '2027-01-10' })).toEqual(added);
      expect(await change(own.hr, own.asha, added.id, {})).toEqual(added);
    });

    it('somebody else was faster: they are named, and nothing is saved', async () => {
      const own = await company();
      const { id } = await add(own.owner, own.asha, { title: 'Licence' });
      await change(own.hr, own.asha, id, { title: 'Driving licence', version: 1 });
      const late = change(own.owner, own.asha, id, { title: 'Car licence', version: 1 });
      await expect(late).rejects.toMatchObject({ response: { code: 'CHANGED_MEANWHILE', details: { by: 'Meena', at: expect.stringMatching(/^2026-12-24T06:30/) } } });
      expect(await refusal(remove(own.owner, own.asha, id, 1))).toBe('409 CHANGED_MEANWHILE');
      expect(await list(own.owner, own.asha)).toMatchObject([{ title: 'Driving licence', version: 2, deleted: null }]);
    });
  });

  describe('deleting one', () => {
    it('hides it from everybody at once and deletes the file; what it was, who, when and why stays', async () => {
      const own = await company();
      const [kept, wrong] = [await add(own.owner, own.asha, { kind: 'CONTRACT' }), await add(own.owner, own.asha, { kind: 'BANK_PROOF', title: 'Passbook of Bala', file: jpeg })];
      const deleted = await remove(own.hr, own.asha, wrong.id, 1);
      expect(deleted).toEqual({ ...wrong, title: null, version: 2, deleted: { by: 'Meena', at: '2026-12-24T06:30:03.000Z', reason: 'It belonged to somebody else' } });
      expect(await fileRows(own)).toMatchObject([{ documentId: kept.id }]);
      expect(filesOf(own)).toHaveLength(1);
      // Added last, and still listed last.
      expect(await list(own.owner, own.asha)).toEqual([kept, deleted]);
      expect(await refusal(open(own.owner, own.asha, wrong.id))).toBe('404 NOT_FOUND');
      expect(await refusal(change(own.owner, own.asha, wrong.id, { title: 'x' }))).toBe('404 NOT_FOUND');
      expect(await story(own.owner, own.asha)).toEqual(['Suganya DOCUMENT_ADDED: CONTRACT', 'Suganya DOCUMENT_ADDED: BANK_PROOF', 'Meena DOCUMENT_DELETED: BANK_PROOF (It belonged to somebody else)']);
      expect(JSON.stringify(await prisma.hrDocument.findUniqueOrThrow({ where: { id: wrong.id } }))).not.toContain('Passbook');
    });

    it('pressed twice, or by two people, it is deleted once', async () => {
      const own = await company();
      const { id } = await add(own.owner, own.asha);
      const [first, second] = [await remove(own.hr, own.asha, id, 1), await remove(own.owner, own.asha, id, 1)];
      expect(second).toEqual(first);
      expect((await story(own.owner, own.asha)).filter((line) => line.includes('DELETED'))).toHaveLength(1);
    });

    it('a file that cannot be deleted now is deleted by the daily job, and is not opened meanwhile', async () => {
      const own = await company();
      const { id } = await add(own.hr, own.asha);
      const noAccess = failing({ storage: { deleteObject: () => Promise.reject(new Error('no access')) } });
      expect(await remove(own.hr, own.asha, id, 1, noAccess)).toMatchObject({ deleted: { by: 'Meena' } });
      expect(filesOf(own)).toHaveLength(1);
      expect(await refusal(open(own.hr, own.asha, id))).toBe('404 NOT_FOUND');
      expect(await TenantContext.exit(() => TenantContext.runWithSystemAccess(() => new DocumentCleanupService(prisma, noAccess).run()))).toEqual({ files: 0, failed: 1 });
      expect(await night()).toEqual({ files: 1, failed: 0 });
      expect([await fileRows(own), filesOf(own)]).toEqual([[], []]);
      expect(await list(own.hr, own.asha)).toMatchObject([{ deleted: { by: 'Meena' } }]);
    });

    it('from 13 May 2027 on the file is really deleted one year after it was added, in the days of the company', async () => {
      const [own, samoa] = [await company(), await company({ timeZone: 'Pacific/Pago_Pago' })];
      const [old, young] = [await add(own.owner, own.asha), await add(own.owner, own.asha)];
      const there = await add(samoa.owner, samoa.asha);
      const middle = await add(own.owner, own.asha);
      // 12 May in both.
      at('2027-05-12T12:00:00Z');
      await remove(own.owner, own.asha, old.id);
      expect(await fileRows(own)).toHaveLength(2);
      // 13 May in India, still the 12th in Samoa.
      at('2027-05-13T06:00:00Z');
      await remove(samoa.owner, samoa.asha, there.id);
      expect(filesOf(samoa)).toEqual([]);
      expect(await remove(own.owner, own.asha, young.id)).toMatchObject({ title: null, deleted: { by: 'Suganya' } });
      expect(await refusal(open(own.owner, own.asha, young.id))).toBe('404 NOT_FOUND');
      expect((await fileRows(own)).map(({ goesAt }) => goesAt?.toISOString())).toEqual(['2027-12-24T06:30:02.000Z', undefined]);
      expect(filesOf(own)).toHaveLength(2);
      expect(await night(new Date('2027-12-24T06:00:00Z'))).toEqual({ files: 0, failed: 0 });
      expect(await night(new Date('2027-12-24T07:00:00Z'))).toEqual({ files: 1, failed: 0 });
      expect(filesOf(own)).toHaveLength(1);
      // More than a year after it was added there is nothing to wait for.
      at('2028-02-01T06:00:00Z');
      await remove(own.owner, own.asha, middle.id);
      expect([await fileRows(own), filesOf(own)]).toEqual([[], []]);
    });

    it('no document goes by itself, also not the one of somebody who has left', async () => {
      const own = await company();
      await add(own.owner, own.asha, { endsOn: '2020-01-01' });
      await prisma.employee.update({ where: { id: own.asha }, data: { status: 'EXITED', exitDate: new Date('2020-01-01') } });
      expect(await night(new Date('2036-01-01T00:00:00Z'))).toEqual({ files: 0, failed: 0 });
      expect(await list(own.owner, own.asha)).toMatchObject([{ deleted: null }]);
    });

    it('when an employee is deleted, the files of their documents go the next night', async () => {
      const own = await company();
      await add(own.owner, own.asha);
      await prisma.employee.delete({ where: { id: own.asha } });
      expect([(await fileRows(own)).map(({ documentId }) => documentId), filesOf(own).length]).toEqual([[null], 1]);
      expect(await night(new Date(Date.parse(NOON) + 25 * HOUR))).toEqual({ files: 1, failed: 0 });
      expect([await fileRows(own), filesOf(own)]).toEqual([[], []]);
    });
  });

  describe('who may what', () => {
    // Started one after the other: a document that is removed first can no longer be changed.
    const everything = (user: RequestUser, employeeId: string, id: string) => [
      () => list(user, employeeId), () => open(user, employeeId, id), () => add(user, employeeId), () => change(user, employeeId, id, { title: 'New' }), () => remove(user, employeeId, id),
    ];
    const answers = async (user: RequestUser, employeeId: string, id: string) => {
      const said: string[] = [];
      for (const work of everything(user, employeeId, id)) said.push(await refusal(work()));
      return said;
    };

    it('of a hidden person only the Owner sees that there is any document, also in the history', async () => {
      const own = await company();
      const { id } = await add(own.owner, own.asha);
      await prisma.employee.update({ where: { id: own.asha }, data: { payHiddenAt: new Date() } });
      expect(await answers(own.hr, own.asha, id)).toEqual(Array(5).fill('403 PAY_HIDDEN'));
      expect(await message(list(own.hr, own.asha))).toBe('Only the Owner sees the documents of this person.');
      expect(await story(own.hr, own.asha)).toEqual([]);
      expect(await story(own.owner, own.asha)).toHaveLength(1);
      expect(await answers(own.owner, own.asha, id)).toEqual(Array(5).fill('done'));
    });

    it('HR sees and opens their own documents, and only the Owner changes them', async () => {
      const own = await company();
      const meena = await hire(own.companyId, 'Meena', { userId: own.hr.id });
      const { id } = await add(own.owner, meena);
      const refused = '403 OWN_RECORD';
      expect(await answers(own.hr, meena, id)).toEqual(['done', 'done', refused, refused, refused]);
      // Also by the record that belongs to the sign-in, when the login is not linked any more.
      await prisma.employee.update({ where: { id: meena }, data: { userId: null } });
      expect(await answers({ ...own.hr, ownEmployeeId: meena }, meena, id)).toEqual(['done', 'done', refused, refused, refused]);
      expect(await answers(own.owner, meena, id)).toEqual(Array(5).fill('done'));
    });

    it('with an HR role nobody else changes documents; without one everybody with the right does', async () => {
      const [withRole, without] = [await company(), await company({ hrRole: false })];
      const admin = (of: Company): RequestUser => ({ ...of.owner, role: RoleName.ADMIN });
      expect(await answers(admin(withRole), withRole.asha, (await add(withRole.owner, withRole.asha)).id)).toEqual(['done', 'done', ...Array(3).fill('403 PEOPLE_READ_ONLY')]);
      expect(await answers(admin(without), without.asha, (await add(without.owner, without.asha)).id)).toEqual(Array(5).fill('done'));
    });

    it('the history shows documents only with the right to see private data', async () => {
      const own = await company();
      await open(own.hr, own.asha, (await add(own.hr, own.asha)).id);
      expect(await story({ ...own.owner, permissions: ['employee:read', 'employee:write'] }, own.asha)).toEqual([]);
      expect(await story(own.owner, own.asha)).toHaveLength(2);
    });

    it('the general log says neither whose document it was nor what', async () => {
      const own = await company();
      const { id } = await add(own.hr, own.asha, { kind: 'BANK_PROOF', title: 'Passbook' });
      await change(own.hr, own.asha, id, { title: 'Bank passbook' });
      await open(own.hr, own.asha, id);
      await remove(own.hr, own.asha, id);
      const log = await prisma.auditLog.findMany({ where: { companyId: own.companyId, entityType: 'EMPLOYEE_DOCUMENT' }, orderBy: { createdAt: 'asc' } });
      expect(log.map(({ action, entityId }) => [action, entityId])).toEqual([['CREATE', id], ['UPDATE', id], ['SECRET_ACCESSED', id], ['DELETE', id]]);
      expect(JSON.stringify(log)).not.toMatch(new RegExp(`${own.asha}|BANK_PROOF|assbook|somebody else`));
    });
  });

  it('every kind of the rules is there, and none for medical papers', async () => {
    const kinds: Record<HrDocumentKind, 1> = { ID_PROOF: 1, ADDRESS_PROOF: 1, BANK_PROOF: 1, APPOINTMENT_LETTER: 1, CONTRACT: 1, CERTIFICATE: 1, NOTICE_SIGNED: 1, BANK_YES_SIGNED: 1, OTHER: 1 };
    const own = await company();
    const added: DocumentDto[] = [];
    for (const kind of Object.keys(kinds) as HrDocumentKind[]) added.unshift(await add(own.hr, own.asha, { kind, aadhaarCovered: kind === 'ID_PROOF' }));
    expect(await list(own.hr, own.asha)).toEqual(added);
  });
});

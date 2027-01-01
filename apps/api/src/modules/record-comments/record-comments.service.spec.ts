import { BadRequestException, ConflictException, ForbiddenException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { RecordCommentsService } from './record-comments.service';
import { person } from './testing';

const at = (minute: number) => new Date(Date.UTC(2026, 11, 28, 10, minute));
const file = (over: object = {}) => ({
  id: 'f1', key: 'fk1', fileName: 'quote.pdf', contentType: 'application/pdf', sizeBytes: 12, state: 'READY',
  storageKey: 'k', deletedAt: null, createdAt: at(0), ...over,
});
const comment = (over: object = {}) => ({
  id: 'c1', companyId: 'co1', recordType: 'PRODUCT', recordId: 'r1', authorId: 'u1', body: 'hello', key: 'key1',
  createdAt: at(1), deletedAt: null, deletedById: null, attachments: [] as object[], ...over,
});

function setup() {
  const prisma = {
    recordComment: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn(async ({ data }) => comment({ ...data, attachments: (data.attachments?.create ?? []).map((a: object, i: number) => file({ id: `f${i}`, state: 'PENDING', ...a })) })),
      update: jest.fn(async ({ data }) => comment({ deletedAt: data.deletedAt, deletedById: data.deletedById, body: 'hello' })),
    },
    recordAttachment: {
      deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findFirst: jest.fn().mockResolvedValue(null),
    },
    approvalRequest: { findMany: jest.fn().mockResolvedValue([]) },
    approvalComment: { findMany: jest.fn().mockResolvedValue([]) },
    user: { findMany: jest.fn().mockResolvedValue([{ id: 'u1', name: 'Asha' }, { id: 'u2', name: 'Ravi' }]) },
  };
  const access = { require: jest.fn().mockResolvedValue({ companyId: 'co1' }) };
  const storage = {
    configured: jest.fn().mockReturnValue(true),
    kind: jest.fn().mockReturnValue('assets_x'),
    put: jest.fn().mockResolvedValue(undefined),
    read: jest.fn().mockResolvedValue(Buffer.from('%PDF-1.7')),
    remove: jest.fn().mockResolvedValue(undefined),
  };
  const accounting = {
    store: jest.fn(async (_company, _kind, _key, _content, write: () => Promise<unknown>, cleanup: () => Promise<unknown>) => {
      try {
        await write();
      } catch (error) {
        await cleanup();
        throw error;
      }
    }),
    remove: jest.fn(async (_company, _kind, _key, remove: () => Promise<unknown>) => remove()),
  };
  const scanner = { scan: jest.fn().mockResolvedValue(undefined) };
  const service = new RecordCommentsService(prisma as never, access as never, storage as never, accounting as never, scanner as never, { people: jest.fn(), check: jest.fn(), tell: jest.fn() } as never);
  return { prisma, access, service, storage, accounting, scanner };
}

const codeOf = async (run: Promise<unknown>) =>
  run.then(
    () => 'ACCEPTED',
    (error) => error.getResponse?.().code ?? error.constructor.name,
  );

const add = (service: RecordCommentsService, dto: object) => service.add(person(), 'PRODUCT', 'r1', { key: 'key1', ...dto });

describe('RecordCommentsService', () => {
  it('checks access before reading or writing', async () => {
    const { prisma, access, service } = setup();
    access.require.mockRejectedValue(new NotFoundException());
    await expect(service.list(person(), 'PRODUCT', 'r1')).rejects.toBeInstanceOf(NotFoundException);
    await expect(add(service, { body: 'x' })).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.removeComment(person(), 'PRODUCT', 'r1', 'c1')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.recordComment.findMany).not.toHaveBeenCalled();
    expect(prisma.recordComment.create).not.toHaveBeenCalled();
  });

  it('adds text and files that are still to come', async () => {
    const { prisma, service } = setup();
    const added = await add(service, { body: '  hello  ', files: [{ key: 'fk1', name: 'a/b/quote.pdf', size: 12 }] });
    const data = prisma.recordComment.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ companyId: 'co1', recordType: 'PRODUCT', recordId: 'r1', authorId: 'u1', body: 'hello', key: 'key1' });
    expect(data.attachments.create).toEqual([
      expect.objectContaining({ companyId: 'co1', key: 'fk1', fileName: 'quote.pdf', sizeBytes: 12 }),
    ]);
    expect(added).toMatchObject({ source: 'RECORD', author: { id: 'u1', name: 'Asha' }, body: 'hello', canDelete: true });
    expect(added.files).toEqual([{ id: 'f0', key: 'fk1', name: 'quote.pdf', size: 12, state: 'PENDING', preview: null }]);
  });

  it('keeps one comment when the same key is sent twice', async () => {
    const { prisma, service } = setup();
    prisma.recordComment.findFirst.mockResolvedValue(comment());
    expect((await add(service, { body: 'hello' })).id).toBe('c1');
    expect(prisma.recordComment.create).not.toHaveBeenCalled();
  });

  it('returns the first comment when two sends race', async () => {
    const { prisma, service } = setup();
    prisma.recordComment.findFirst.mockResolvedValueOnce(null).mockResolvedValue(comment());
    prisma.recordComment.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' }));
    expect((await add(service, { body: 'hello' })).id).toBe('c1');
  });

  it.each([
    ['another author', { authorId: 'u2' }],
    ['another record', { recordId: 'r2' }],
    ['another kind of record', { recordType: 'PURCHASE_ORDER' }],
  ])('answers a conflict when the key belongs to %s', async (_what, over) => {
    const { prisma, service } = setup();
    prisma.recordComment.findFirst.mockResolvedValue(comment(over));
    await expect(add(service, { body: 'hello' })).rejects.toBeInstanceOf(ConflictException);
  });

  it.each([
    ['no text and no files', { body: '   ' }, 'EMPTY_COMMENT'],
    ['11 files', { files: Array.from({ length: 11 }, (_, i) => ({ key: `k${i}`, name: 'a.pdf', size: 1 })) }, 'TOO_MANY_FILES'],
    ['a program', { files: [{ key: 'k', name: 'run.exe', size: 1 }] }, 'FILE_TYPE_REFUSED'],
    ['an empty file', { files: [{ key: 'k', name: 'a.pdf', size: 0 }] }, 'EMPTY_FILE'],
    ['a file over 15 MB', { files: [{ key: 'k', name: 'a.pdf', size: 15 * 1024 * 1024 + 1 }] }, 'FILE_TOO_LARGE'],
    ['the same file twice', { files: [{ key: 'k', name: 'a.pdf', size: 1 }, { key: 'k', name: 'b.pdf', size: 1 }] }, 'DUPLICATE_FILE'],
  ])('refuses %s', async (_what, dto, code) => {
    const { prisma, service } = setup();
    expect(await codeOf(add(service, dto))).toBe(code);
    expect(prisma.recordComment.create).not.toHaveBeenCalled();
  });

  it.each([
    ['the author', { role: 'VIEWER', shopId: 's1' }, true],
    ['the owner', { id: 'u9', role: 'OWNER' }, true],
    ['an admin', { id: 'u9', role: 'ADMIN' }, true],
    ['anyone else', { id: 'u9', role: 'INVENTORY_MANAGER' }, false],
  ] as const)('lets %s delete: %s', async (_who, over, allowed) => {
    const { prisma, service } = setup();
    prisma.recordComment.findFirst.mockResolvedValue(comment());
    const run = service.removeComment(person(over as never), 'PRODUCT', 'r1', 'c1');
    if (allowed) await expect(run).resolves.toBeDefined();
    else await expect(run).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.recordComment.update).toHaveBeenCalledTimes(allowed ? 1 : 0);
  });

  it('looks a comment up on the record it was asked for', async () => {
    const { prisma, service } = setup();
    await expect(service.removeComment(person(), 'PRODUCT', 'r1', 'c1')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.recordComment.findFirst.mock.calls[0][0].where).toEqual({ id: 'c1', companyId: 'co1', recordType: 'PRODUCT', recordId: 'r1' });
  });

  it('returns a deleted comment without text or files, naming who deleted it', async () => {
    const { prisma, service } = setup();
    prisma.recordComment.findMany.mockResolvedValue([comment({ deletedAt: at(5), deletedById: 'u2', attachments: [file()] })]);
    const [only] = await service.list(person(), 'PRODUCT', 'r1');
    expect(only).toMatchObject({ body: null, files: [], canDelete: false, deleted: { at: at(5).toISOString(), byName: 'Ravi' } });
  });

  it('shows files by their kind and leaves out removed ones', async () => {
    const { prisma, service } = setup();
    prisma.recordComment.findMany.mockResolvedValue([
      comment({ attachments: [file(), file({ id: 'f2', key: 'fk2', contentType: 'image/png', fileName: 'a.png' }), file({ id: 'f3', deletedAt: at(2) })] }),
    ]);
    const [only] = await service.list(person(), 'PRODUCT', 'r1');
    expect(only.files.map((f) => [f.id, f.preview])).toEqual([['f1', 'pdf'], ['f2', 'image']]);
  });

  it('removes a file not uploaded yet at once and only marks a stored one', async () => {
    const { prisma, service } = setup();
    prisma.recordComment.findFirst.mockResolvedValue(comment({ attachments: [file({ state: 'PENDING' }), file({ id: 'f2' })] }));
    await service.removeFile(person(), 'PRODUCT', 'r1', 'c1', 'f1');
    expect(prisma.recordAttachment.deleteMany).toHaveBeenCalledWith({ where: { id: 'f1', companyId: 'co1', state: 'PENDING' } });
    expect(prisma.recordAttachment.updateMany).not.toHaveBeenCalled();
    await service.removeFile(person(), 'PRODUCT', 'r1', 'c1', 'f2');
    expect(prisma.recordAttachment.updateMany.mock.calls[0][0].data.deletedById).toBe('u1');
  });

  it('counts a comment with nothing left as deleted', async () => {
    const { prisma, service } = setup();
    prisma.recordComment.findFirst.mockResolvedValue(comment({ body: null, attachments: [file()] }));
    await service.removeFile(person(), 'PRODUCT', 'r1', 'c1', 'f1');
    expect(prisma.recordComment.update.mock.calls[0][0].data.deletedById).toBe('u1');
  });

  it('lets nobody else remove a file, and answers not found for an unknown one', async () => {
    const { prisma, service } = setup();
    prisma.recordComment.findFirst.mockResolvedValue(comment({ attachments: [file()] }));
    await expect(service.removeFile(person({ id: 'u9', role: 'SALES' }), 'PRODUCT', 'r1', 'c1', 'f1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.removeFile(person(), 'PRODUCT', 'r1', 'c1', 'nope')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('merges a material request’s approval comments by time, for people who see them in Approvals', async () => {
    const { prisma, service } = setup();
    prisma.recordComment.findMany.mockResolvedValue([comment({ recordType: 'MATERIAL_REQUEST', createdAt: at(3) })]);
    prisma.approvalRequest.findMany.mockResolvedValue([{ id: 'a0' }, { id: 'a1' }]);
    prisma.approvalComment.findMany.mockResolvedValue([{ id: 'ac1', userId: 'u2', comment: 'why so many?', createdAt: at(1) }]);

    const rows = await service.list(person({ role: 'EMPLOYEE', shopId: 's1' }), 'MATERIAL_REQUEST', 'r1');

    expect(rows.map((r) => [r.source, r.body, r.canDelete])).toEqual([
      ['APPROVAL', 'why so many?', false],
      ['RECORD', 'hello', true],
    ]);
    expect(prisma.approvalRequest.findMany.mock.calls[0][0].where).toEqual({
      companyId: 'co1', approvalType: 'MATERIAL_REQUEST', referenceId: 'r1', OR: [{ requestedBy: 'u1' }, { assignedTo: 'u1' }],
    });
    expect(prisma.approvalComment.findMany.mock.calls[0][0].where).toEqual({ approvalId: { in: ['a0', 'a1'] } });

    await service.list(person(), 'MATERIAL_REQUEST', 'r1');
    expect(prisma.approvalRequest.findMany.mock.calls[1][0].where).toEqual({ companyId: 'co1', approvalType: 'MATERIAL_REQUEST', referenceId: 'r1' });
  });

  it('asks Approvals nothing for other records', async () => {
    const { prisma, service } = setup();
    await service.list(person(), 'PURCHASE_ORDER', 'r1');
    expect(prisma.approvalRequest.findMany).not.toHaveBeenCalled();
  });
});

describe('RecordCommentsService files', () => {
  const PDF = { buffer: Buffer.from('%PDF-1.7 hello') } as Express.Multer.File;
  const pending = (over: object = {}) => file({ state: 'PENDING', storageKey: null, contentType: null, ...over });
  const withFile = (over: object = {}, own: object = {}) => {
    const made = setup();
    made.prisma.recordComment.findFirst.mockResolvedValue(comment({ attachments: [pending(own)], ...over }));
    return made;
  };
  const upload = (service: RecordCommentsService, who = person(), upload_ = PDF) =>
    service.upload(who, 'PRODUCT', 'r1', 'c1', 'f1', upload_);

  it('stores the bytes under a new key and marks the file ready', async () => {
    const { prisma, storage, accounting, service } = withFile();
    const saved = await upload(service);
    const [company, kind, key, content] = accounting.store.mock.calls[0];
    expect([company, kind]).toEqual(['co1', 'assets_x']);
    expect(key).toMatch(/^tenant-co1\/attachments\/f1\/[0-9a-f-]{36}$/);
    expect(content).toBe(PDF.buffer);
    expect(storage.put).toHaveBeenCalledWith(key, PDF.buffer, 'application/pdf');
    expect(prisma.recordAttachment.updateMany).toHaveBeenCalledWith({
      where: { id: 'f1', companyId: 'co1', state: 'PENDING', deletedAt: null },
      data: { state: 'READY', storageKey: key, contentType: 'application/pdf', sizeBytes: PDF.buffer.length },
    });
    expect(saved).toMatchObject({ id: 'f1', state: 'READY', preview: 'pdf', size: PDF.buffer.length });
  });

  it('lets only the author upload', async () => {
    const { accounting, service } = withFile();
    await expect(upload(service, person({ id: 'u9' }))).rejects.toBeInstanceOf(ForbiddenException);
    expect(accounting.store).not.toHaveBeenCalled();
  });

  it('answers a file already stored without storing it again', async () => {
    const { accounting, service } = withFile({}, { state: 'READY', storageKey: 'k', contentType: 'application/pdf' });
    expect((await upload(service)).state).toBe('READY');
    expect(accounting.store).not.toHaveBeenCalled();
  });

  it.each([
    ['an unknown file', {}, {}, 'f9'],
    ['a removed file', {}, { deletedAt: at(2) }, 'f1'],
    ['a deleted comment', { deletedAt: at(2) }, {}, 'f1'],
  ])('answers not found for %s', async (_what, over, own, fileId) => {
    const { accounting, service } = withFile(over, own);
    await expect(service.upload(person(), 'PRODUCT', 'r1', 'c1', fileId, PDF)).rejects.toBeInstanceOf(NotFoundException);
    expect(accounting.store).not.toHaveBeenCalled();
  });

  it('refuses a blocked file, going by the name the comment was sent with', async () => {
    const { accounting, service } = withFile({}, { fileName: 'quote.pdf' });
    await expect(upload(service, person(), { buffer: Buffer.from('MZ....') } as Express.Multer.File)).rejects.toBeInstanceOf(BadRequestException);
    expect(accounting.store).not.toHaveBeenCalled();
  });

  it('refuses an upload with no file in it', async () => {
    const { service } = withFile();
    await expect(service.upload(person(), 'PRODUCT', 'r1', 'c1', 'f1', undefined)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('stores nothing the virus scanner stops', async () => {
    const { accounting, scanner, service } = withFile();
    scanner.scan.mockRejectedValue(new BadRequestException({ code: 'FILE_BLOCKED' }));
    await expect(upload(service)).rejects.toBeInstanceOf(BadRequestException);
    expect(accounting.store).not.toHaveBeenCalled();
  });

  it('leaves the file waiting when the write fails, and uses another key next time', async () => {
    const { prisma, storage, accounting, service } = withFile();
    storage.put.mockRejectedValueOnce(new Error('disk full'));
    await expect(upload(service)).rejects.toThrow('disk full');
    expect(prisma.recordAttachment.updateMany).not.toHaveBeenCalled();
    expect(storage.remove).toHaveBeenCalledTimes(1);
    await upload(service);
    expect(accounting.store.mock.calls[0][2]).not.toBe(accounting.store.mock.calls[1][2]);
  });

  it('removes what it just wrote when the file was deleted meanwhile', async () => {
    const { prisma, storage, accounting, service } = withFile();
    prisma.recordAttachment.updateMany.mockResolvedValue({ count: 0 });
    await expect(upload(service)).rejects.toBeInstanceOf(NotFoundException);
    const key = accounting.store.mock.calls[0][2];
    expect(accounting.remove.mock.calls[0].slice(0, 3)).toEqual(['co1', 'assets_x', key]);
    expect(storage.remove).toHaveBeenCalledWith(key);
  });

  it('keeps one object when the same file is sent twice at once', async () => {
    const { prisma, storage, service } = withFile();
    prisma.recordAttachment.updateMany.mockResolvedValue({ count: 0 });
    prisma.recordAttachment.findFirst.mockResolvedValue(file({ state: 'READY', storageKey: 'other' }));
    expect((await upload(service)).state).toBe('READY');
    expect(storage.remove).toHaveBeenCalledTimes(1);
    expect(storage.remove).not.toHaveBeenCalledWith('other');
  });

  it('writes nothing while attachment storage is not set up', async () => {
    const { storage, accounting, service } = withFile();
    storage.configured.mockReturnValue(false);
    await expect(upload(service)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(accounting.store).not.toHaveBeenCalled();
  });

  it('opens a stored file of this comment', async () => {
    const { storage, service } = withFile({}, { state: 'READY', storageKey: 'k1', contentType: 'application/pdf' });
    expect(await service.open(person(), 'PRODUCT', 'r1', 'c1', 'f1')).toEqual({
      name: 'quote.pdf',
      contentType: 'application/pdf',
      content: Buffer.from('%PDF-1.7'),
    });
    expect(storage.read).toHaveBeenCalledWith('k1');
  });

  it.each([
    ['another record’s file', {}, { state: 'READY', storageKey: 'k1' }, 'f9'],
    ['a file still waiting', {}, {}, 'f1'],
    ['a removed file', {}, { state: 'READY', storageKey: 'k1', deletedAt: at(2) }, 'f1'],
    ['a deleted comment’s file', { deletedAt: at(2) }, { state: 'READY', storageKey: 'k1' }, 'f1'],
  ])('does not open %s', async (_what, over, own, fileId) => {
    const { storage, service } = withFile(over, own);
    await expect(service.open(person(), 'PRODUCT', 'r1', 'c1', fileId)).rejects.toBeInstanceOf(NotFoundException);
    expect(storage.read).not.toHaveBeenCalled();
  });
});

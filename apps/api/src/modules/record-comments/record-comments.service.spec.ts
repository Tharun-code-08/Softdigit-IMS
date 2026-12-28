import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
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
    },
    approvalRequest: { findMany: jest.fn().mockResolvedValue([]) },
    approvalComment: { findMany: jest.fn().mockResolvedValue([]) },
    user: { findMany: jest.fn().mockResolvedValue([{ id: 'u1', name: 'Asha' }, { id: 'u2', name: 'Ravi' }]) },
  };
  const access = { require: jest.fn().mockResolvedValue({ companyId: 'co1' }) };
  const service = new RecordCommentsService(prisma as never, access as never);
  return { prisma, access, service };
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

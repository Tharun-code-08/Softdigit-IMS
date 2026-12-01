import { BadRequestException, NotFoundException } from '@nestjs/common';
import * as XLSX from 'xlsx';
import type { RequestUser } from '@/common/types/request-user';
import { AssistantController } from './assistant.controller';
import { AssistantGuardService } from './assistant-guard';
import { MAX_ASSISTANT_FILES, toAttachments, type IncomingFile } from './assistant-attachments';

function guard() {
  return new AssistantGuardService({ get: jest.fn((key: string) => (key === 'JWT_SECRET' ? 'x'.repeat(40) : undefined)) } as never);
}

const user = { id: 'u1', companyId: 'c1', permissions: ['product:write'] } as unknown as RequestUser;

function file(name: string, mimetype: string, buffer: Buffer): IncomingFile {
  return { originalname: name, mimetype, buffer, size: buffer.length };
}

describe('toAttachments', () => {
  it('reads a CSV sheet into tab-separated text', () => {
    const [attachment] = toAttachments([file('items.csv', 'text/csv', Buffer.from('Name,Price\nBolt,12\nNut,3\n'))]);
    expect(attachment).toMatchObject({ kind: 'text', name: 'items.csv' });
    expect(attachment.kind === 'text' && attachment.text).toContain('Name\tPrice\nBolt\t12\nNut\t3');
  });

  it('reads an Excel workbook', () => {
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['SKU', 'Qty'], ['A1', 5]]), 'Stock');
    const buffer = XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
    const [attachment] = toAttachments([file('stock.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer)]);
    expect(attachment.kind === 'text' && attachment.text).toContain('Sheet "Stock"');
    expect(attachment.kind === 'text' && attachment.text).toContain('A1\t5');
  });

  it('passes photos and PDFs on as images and documents', () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    const pdf = Buffer.from('%PDF-1.7 test');
    const [image, doc] = toAttachments([file('bill.png', 'image/png', png), file('bill.pdf', 'application/pdf', pdf)]);
    expect(image).toEqual({ kind: 'image', name: 'bill.png', mediaType: 'image/png', data: png.toString('base64') });
    expect(doc).toEqual({ kind: 'pdf', name: 'bill.pdf', data: pdf.toString('base64') });
  });

  it('refuses unsupported files, fake PDFs, and too many files', () => {
    expect(() => toAttachments([file('run.exe', 'application/octet-stream', Buffer.from('MZ'))])).toThrow(BadRequestException);
    expect(() => toAttachments([file('fake.pdf', 'application/pdf', Buffer.from('not a pdf'))])).toThrow(/not a real PDF/);
    const many = Array.from({ length: MAX_ASSISTANT_FILES + 1 }, (_, i) => file(`n${i}.txt`, 'text/plain', Buffer.from('x')));
    expect(() => toAttachments(many)).toThrow(/up to/);
  });

  it('strips paths and quotes from file names', () => {
    const [attachment] = toAttachments([file('..\\..\\evil"name.txt', 'text/plain', Buffer.from('hello'))]);
    expect(attachment.name).toBe('evilname.txt');
  });
});

describe('AssistantController drafts', () => {
  function setup(task: Record<string, unknown> | null) {
    const prisma = { agentTask: { findFirst: jest.fn().mockResolvedValue(task) } };
    const flow = { approveAs: jest.fn().mockResolvedValue({ ok: true, reply: '✅ Done' }) };
    const tasks = { cancel: jest.fn().mockResolvedValue(true) };
    const controller = new AssistantController({} as never, guard(), prisma as never, flow as never, tasks as never);
    return { controller, prisma, flow, tasks };
  }
  const draft = { id: '0b3f1d6e-5a4a-4d43-9a0e-111111111111', taskNumber: 4, status: 'WAITING_APPROVAL', steps: [] };

  it('approves only the user\'s own in-app draft, in their company', async () => {
    const { controller, prisma, flow } = setup(draft);
    expect(await controller.approve(user, draft.id)).toEqual({ status: 'ok', reply: '✅ Done' });
    expect(prisma.agentTask.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id: draft.id,
        companyId: 'c1',
        requestedById: 'u1',
        conversation: { userChannelLink: { channel: 'IN_APP', userId: 'u1' } },
      }),
    }));
    expect(flow.approveAs).toHaveBeenCalledWith(user, draft);
  });

  it('does not run a draft that was already decided', async () => {
    const { controller, flow } = setup({ ...draft, status: 'COMPLETED' });
    expect((await controller.approve(user, draft.id)).status).toBe('failure');
    expect(flow.approveAs).not.toHaveBeenCalled();
  });

  it('cancels a draft, and hides drafts that are not the user\'s', async () => {
    const own = setup(draft);
    expect((await own.controller.cancel(user, draft.id)).status).toBe('ok');
    expect(own.tasks.cancel).toHaveBeenCalledWith(draft.id, 'Cancelled in the app');
    const other = setup(null);
    await expect(other.controller.approve(user, draft.id)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('accepts files with or without a message, and refuses an empty request', async () => {
    const orchestrator = { respondInApp: jest.fn().mockResolvedValue({ status: 'ok', reply: 'Got it' }) };
    const controller = new AssistantController(orchestrator as never, guard(), {} as never, {} as never, {} as never);
    const csv = file('items.csv', 'text/csv', Buffer.from('Name\nBolt\n'));
    await controller.chatWithFiles(user, [csv], { history: JSON.stringify([{ role: 'user', text: 'hi' }]) });
    const [, history, message, attachments] = orchestrator.respondInApp.mock.calls[0];
    expect(history).toEqual([{ role: 'user', text: 'hi' }]);
    expect(message).toMatch(/attached file/);
    expect(attachments).toHaveLength(1);
    await expect(controller.chatWithFiles(user, [], { message: '  ' })).rejects.toBeInstanceOf(BadRequestException);
  });
});

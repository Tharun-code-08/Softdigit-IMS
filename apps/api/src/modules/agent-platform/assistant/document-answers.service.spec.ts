import { ConflictException } from '@nestjs/common';
import { DocumentAnswersService, documentUpload } from './document-answers.service';

const user = { id: 'u1', companyId: 'c1' } as never;
const bill = Buffer.from('a photo of a bill');

describe('a paper sent again under the same key', () => {
  it('is read in the same turn, and in another for another file, note, person or key', () => {
    const first = documentUpload(user, 'key-12345678', bill, 'receive this');
    expect(documentUpload(user, 'key-12345678', Buffer.from('a photo of a bill'), 'receive this')).toEqual(first);
    // Turn ids are stored as UUIDs.
    expect(first.turnId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/);
    const others = [
      documentUpload(user, 'key-12345678', Buffer.from('another bill'), 'receive this'),
      documentUpload(user, 'key-12345678', bill, 'make a PO'),
      documentUpload(user, 'key-87654321', bill, 'receive this'),
      documentUpload({ id: 'u2', companyId: 'c1' } as never, 'key-12345678', bill, 'receive this'),
      documentUpload({ id: 'u1', companyId: 'c2' } as never, 'key-12345678', bill, 'receive this'),
    ];
    expect(new Set([first, ...others].map((upload) => upload.turnId)).size).toBe(others.length + 1);
  });

  function store() {
    const rows = new Map<string, { result: unknown; expiresAt: Date | null }>();
    const tx = {
      idempotencyKey: {
        findUnique: jest.fn(async ({ where }: { where: { key: string } }) => rows.get(where.key) ?? null),
        upsert: jest.fn(async ({ create }: { create: { key: string; result: unknown; expiresAt: Date | null } }) => rows.set(create.key, create)),
      },
    };
    const prisma = { $transaction: jest.fn(async (run: (client: unknown) => unknown) => run(tx)) };
    return new DocumentAnswersService(prisma as never);
  }

  it('gets the answer already given, and is refused when the key was used for something else', async () => {
    const answers = store();
    const upload = documentUpload(user, 'key-12345678', bill, '');
    expect(await answers.find(upload)).toBeNull();
    await answers.keep(user, upload, { status: 'ok', reply: 'A bill from Acme.' });
    expect(await answers.find(upload)).toEqual({ status: 'ok', reply: 'A bill from Acme.' });
    await expect(answers.find(documentUpload(user, 'key-12345678', Buffer.from('another bill'), ''))).rejects.toBeInstanceOf(ConflictException);
  });
});

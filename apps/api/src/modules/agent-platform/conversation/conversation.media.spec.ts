import { ConversationService } from './conversation.service';

const link = { id: 'link1', companyId: 'c1', status: 'ACTIVE', lastSeenAt: new Date() };

function setup(options: { download?: unknown; pending?: unknown; reply?: string } = {}) {
  const created: Array<{ body?: string; direction?: string }> = [];
  const prisma = {
    message: {
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn(async ({ data }: { data: { body?: string; direction?: string } }) => {
        created.push(data);
        return { id: `m${created.length}` };
      }),
    },
    userChannelLink: { findUnique: jest.fn().mockResolvedValue(link) },
    conversation: { findFirst: jest.fn().mockResolvedValue({ id: 'conv1' }), update: jest.fn().mockReturnValue({}) },
    $transaction: jest.fn(async (ops: Array<Promise<unknown>>) => Promise.all(ops)),
  };
  const links = { touchLastSeen: jest.fn().mockResolvedValue(undefined) };
  const orchestrator = { respond: jest.fn().mockResolvedValue(options.reply ?? 'I read 2 products. Want me to draft them?') };
  const tasks = { findPending: jest.fn().mockResolvedValue(options.pending ?? null) };
  const taskFlow = { pendingReminder: jest.fn().mockReturnValue('reminder') };
  const summarization = { maybeSummarize: jest.fn().mockResolvedValue(undefined) };
  const queue = { add: jest.fn().mockResolvedValue(undefined) };
  const whatsapp = { downloadMedia: jest.fn().mockResolvedValue(options.download ?? null) };
  const service = new ConversationService(
    prisma as never,
    links as never,
    {} as never,
    orchestrator as never,
    tasks as never,
    taskFlow as never,
    {} as never,
    summarization as never,
    queue as never,
    whatsapp as never,
  );
  return { service, prisma, orchestrator, whatsapp, queue, created };
}

const flush = async () => {
  for (let i = 0; i < 10; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

describe('ConversationService.handleInboundMedia', () => {
  it('downloads a spreadsheet, reads it and hands it to the assistant with the caption', async () => {
    const csv = Buffer.from('Name,Price\nBolt,12\nNut,3\n');
    const { service, orchestrator, whatsapp, created } = setup({ download: { buffer: csv, mimeType: 'text/csv', size: csv.length } });
    await service.handleInboundMedia({
      waMessageId: 'wa1', from: '919800000000', mediaType: 'document', mediaId: 'MEDIA1', mimeType: 'text/csv', fileName: 'items.csv', caption: 'add these products',
    });
    await flush();

    expect(whatsapp.downloadMedia).toHaveBeenCalledWith('MEDIA1', expect.any(Number));
    expect(created[0].body).toBe('[document: items.csv] add these products');
    const [, , text, , pending, attachments] = orchestrator.respond.mock.calls[0];
    expect(text).toBe('add these products');
    expect(pending).toBeUndefined();
    expect(attachments[0]).toMatchObject({ kind: 'text', name: 'items.csv' });
    expect(attachments[0].text).toContain('Bolt\t12');
    expect(created.at(-1)?.body).toBe('I read 2 products. Want me to draft them?');
  });

  it('passes a photo on as an image, with a default question when there is no caption', async () => {
    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]);
    const { service, orchestrator } = setup({ download: { buffer: jpg, mimeType: 'image/jpeg', size: jpg.length } });
    await service.handleInboundMedia({ waMessageId: 'wa2', from: '919800000000', mediaType: 'image', mediaId: 'IMG1', mimeType: 'image/jpeg' });
    await flush();
    const [, , text, , , attachments] = orchestrator.respond.mock.calls[0];
    expect(text).toMatch(/attached file/);
    expect(attachments[0]).toMatchObject({ kind: 'image', mediaType: 'image/jpeg', name: 'whatsapp-image.jpg' });
  });

  it('says so when the file cannot be downloaded or is too big, without calling the AI', async () => {
    const failed = setup({ download: null });
    await failed.service.handleInboundMedia({ waMessageId: 'wa3', from: '9198', mediaType: 'image', mediaId: 'X' });
    await flush();
    expect(failed.orchestrator.respond).not.toHaveBeenCalled();
    expect(failed.created.at(-1)?.body).toMatch(/could not download/);

    const big = setup({ download: { tooLarge: true } });
    await big.service.handleInboundMedia({ waMessageId: 'wa4', from: '9198', mediaType: 'document', mediaId: 'Y', fileName: 'big.xlsx' });
    await flush();
    expect(big.created.at(-1)?.body).toMatch(/too big/);
  });

  it('still answers voice notes and stickers with the friendly text-only reply', async () => {
    const { service, whatsapp, created } = setup();
    await service.handleInboundMedia({ waMessageId: 'wa5', from: '9198', mediaType: 'audio' });
    expect(whatsapp.downloadMedia).not.toHaveBeenCalled();
    expect(created.at(-1)?.body).toMatch(/not voice notes/);
  });

  it('ignores a message it has already seen', async () => {
    const { service, prisma, whatsapp } = setup();
    prisma.message.findUnique.mockResolvedValue({ id: 'old' });
    await service.handleInboundMedia({ waMessageId: 'dup', from: '9198', mediaType: 'image', mediaId: 'Z' });
    expect(whatsapp.downloadMedia).not.toHaveBeenCalled();
  });
});

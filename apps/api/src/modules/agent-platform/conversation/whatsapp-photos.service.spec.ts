import { ChannelLinkStatus } from '@prisma/client';
import { MediaError } from '../channels/whatsapp/whatsapp.adapter';
import type { PhotoReply } from '../ai/ai-orchestrator.service';
import * as attachmentInspection from '../assistant/attachment-inspection';
import { WhatsAppPhotoService, draftButtons, photoReplyToOutbound, turnIdFor } from './whatsapp-photos.service';

type Row = Record<string, unknown> & { id: string; conversationId: string; direction: string; type: string; status: string; createdAt: Date; turnId?: string | null };

const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(32)]);
const link = { id: 'link-1', companyId: 'c1', userId: 'u1', status: ChannelLinkStatus.ACTIVE };
const conversation = { id: 'conv-1', companyId: 'c1', userChannelLink: link, userChannelLinkId: 'link-1', summary: null };

/** Rows match a `where`: plain values, `{ in }`, and `{ gt | gte | lte }` on dates, as the service uses them. */
function matches(row: Row, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([key, want]) => {
    const have = row[key];
    if (want && typeof want === 'object' && !(want instanceof Date)) {
      const w = want as { in?: unknown[]; gt?: Date; gte?: Date; lte?: Date };
      if (w.in) return w.in.includes(have);
      if (w.gt) return (have as Date) > w.gt;
      if (w.gte) return (have as Date) >= w.gte;
      if (w.lte) return (have as Date) <= w.lte;
    }
    return have === want;
  });
}

function harness(env: Record<string, string> = {}) {
  const rows: Row[] = [];
  let seq = 0;
  let clock = new Date('2026-12-11T10:00:00Z').getTime();
  const prisma = {
    message: {
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `m${++seq}`, createdAt: new Date((clock += 1000)), turnId: null, ...data } as Row;
        rows.push(row);
        return row;
      }),
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
        const row = rows.find((r) => r.id === where.id);
        return row ? { ...row, conversation } : null;
      }),
      findMany: jest.fn(async ({ where }: { where: Record<string, unknown> }) => rows.filter((r) => matches(r, where)).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))),
      count: jest.fn(async ({ where }: { where: Record<string, unknown> }) => rows.filter((r) => matches(r, where)).length),
      updateMany: jest.fn(async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        const hit = rows.filter((r) => matches(r, where));
        for (const r of hit) Object.assign(r, data);
        return { count: hit.length };
      }),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => Object.assign(rows.find((r) => r.id === where.id)!, data)),
    },
    conversation: { update: jest.fn().mockResolvedValue(conversation) },
    $transaction: jest.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
  };
  const queue = { add: jest.fn().mockResolvedValue(undefined) };
  const adapter = { markRead: jest.fn().mockResolvedValue(undefined), downloadMedia: jest.fn().mockResolvedValue({ buffer: jpeg, mimeType: 'image/jpeg' }) };
  const okReply: PhotoReply = { body: 'Draft', action: { kind: 'draft', taskNumber: 8, blocked: false }, readings: [{ number: 41, rendering: '[Photo reading #41] ...' }], failed: false };
  const orchestrator = { respondToPhotos: jest.fn().mockResolvedValue(okReply), busy: jest.fn().mockResolvedValue(false) };
  const reading = { maxPhotos: () => 4 };
  const outbox = { queueReply: jest.fn().mockResolvedValue(undefined), queueText: jest.fn().mockResolvedValue(undefined) };
  const links = { touchLastSeen: jest.fn().mockResolvedValue(undefined) };
  const config = { get: (k: string) => env[k] };
  const storage = { readBuffer: jest.fn().mockResolvedValue(jpeg) };
  const service = new WhatsAppPhotoService(prisma as never, config as never, adapter as never, orchestrator as never, reading as never, outbox as never, links as never, queue as never, storage as never);
  const arrive = async (n: number, extra: Record<string, unknown> = {}) => {
    await service.receive(link as never, conversation as never, { waMessageId: `wamid.${n}`, from: '919800000001', kind: 'image', mediaId: `M${n}`, mimeType: 'image/jpeg', ...extra });
    return rows[rows.length - 1]!;
  };
  return { service, rows, prisma, queue, adapter, orchestrator, outbox, okReply, arrive, storage };
}

describe('WhatsAppPhotoService.receive', () => {
  it('saves the photo at once, ticks it read with the typing sign, and queues a delayed job for it', async () => {
    const h = harness();
    const row = await h.arrive(1, { caption: 'make a PO' });
    expect(row).toMatchObject({ type: 'image', status: 'RECEIVED', direction: 'IN', body: '[photo] make a PO', waMessageId: 'wamid.1' });
    expect(h.adapter.markRead).toHaveBeenCalledWith('wamid.1', { typing: true });
    expect(h.queue.add).toHaveBeenCalledWith('collect', { messageId: row.id }, expect.objectContaining({ delay: 4000, jobId: `photo-${row.id}`, attempts: 3 }));
  });

  it('takes the wait for more photos from WHATSAPP_ALBUM_WINDOW_MS', async () => {
    const h = harness({ WHATSAPP_ALBUM_WINDOW_MS: '250' });
    await h.arrive(1);
    expect(h.queue.add.mock.calls[0]![2]).toMatchObject({ delay: 250 });
    expect(harness({ WHATSAPP_ALBUM_WINDOW_MS: '999999' }).service.windowMs()).toBe(30_000);
    expect(harness({ WHATSAPP_ALBUM_WINDOW_MS: 'soon' }).service.windowMs()).toBe(4000);
  });

  it('holds what is typed next as the note of photos still waiting, but not for stale ones', async () => {
    const h = harness();
    expect(await h.service.hasWaitingPhotos('conv-1')).toBe(false);
    const row = await h.arrive(1);
    row.createdAt = new Date();
    expect(await h.service.hasWaitingPhotos('conv-1')).toBe(true);
    row.createdAt = new Date(Date.now() - 10 * 60_000);
    expect(await h.service.hasWaitingPhotos('conv-1')).toBe(false);
  });

  it('ignores a redelivered photo whose first copy is already saved and queued', async () => {
    const h = harness();
    h.prisma.message.create.mockRejectedValueOnce({ code: 'P2002' });
    await h.service.receive(link as never, conversation as never, { waMessageId: 'wamid.1', from: '919800000001', kind: 'image', mediaId: 'M1', mimeType: 'image/jpeg' });
    expect(h.queue.add).not.toHaveBeenCalled();
    expect(h.adapter.markRead).not.toHaveBeenCalled();
  });
});

describe('WhatsAppPhotoService.collect', () => {
  it('reads photos sent together as one note: one reading call, one reply, the typed words as the caption', async () => {
    const h = harness();
    const a = await h.arrive(1, { caption: 'for Ravi' });
    const b = await h.arrive(2);
    const c = await h.arrive(3);
    // Words typed after the third photo.
    const words = await (h.prisma.message.create as jest.Mock)({ data: { conversationId: 'conv-1', direction: 'IN', type: 'text', body: 'make a PO', status: 'RECEIVED' } });
    await h.service.markAsNote(words.id);

    // The first two jobs find a newer photo and leave it to the last.
    await h.service.collect(a.id);
    await h.service.collect(b.id);
    expect(h.orchestrator.respondToPhotos).not.toHaveBeenCalled();

    await h.service.collect(c.id);
    expect(h.orchestrator.respondToPhotos).toHaveBeenCalledTimes(1);
    const [, , input] = h.orchestrator.respondToPhotos.mock.calls[0]!;
    expect(input.attachments).toHaveLength(3);
    expect(input.caption).toBe('for Ravi\nmake a PO');
    expect(input.turnId).toBe(turnIdFor(c.id));
    expect(h.adapter.downloadMedia).toHaveBeenCalledTimes(3);
    expect(h.outbox.queueReply).toHaveBeenCalledTimes(1);
    expect(h.outbox.queueReply.mock.calls[0]![1]).toMatchObject({ body: 'Draft', payload: { readings: [{ number: 41 }] } });
    expect(h.rows.filter((r) => ['image', 'note'].includes(r.type)).every((r) => r.status === 'READ')).toBe(true);

    // The same job run again changes nothing.
    await h.service.collect(c.id);
    expect(h.orchestrator.respondToPhotos).toHaveBeenCalledTimes(1);
    expect(h.outbox.queueReply).toHaveBeenCalledTimes(1);
  });

  it('adds a link to open the draft on the web, only when the web address is set and a draft was made', async () => {
    const h = harness({ PUBLIC_WEB_URL: 'https://app.example.com/' });
    const a = await h.arrive(1);
    await h.service.collect(a.id);
    expect(h.outbox.queueReply.mock.calls[0]![1].body).toContain('Edit it on the web: https://app.example.com/?assistant=conv-1');

    const plain = harness();
    const b = await plain.arrive(1);
    await plain.service.collect(b.id);
    expect(plain.outbox.queueReply.mock.calls[0]![1].body).toBe('Draft');

    const noDraft = harness({ PUBLIC_WEB_URL: 'https://app.example.com' });
    noDraft.orchestrator.respondToPhotos.mockResolvedValue({ ...noDraft.okReply, action: { kind: 'none' } });
    const c = await noDraft.arrive(1);
    await noDraft.service.collect(c.id);
    expect(noDraft.outbox.queueReply.mock.calls[0]![1].body).toBe('Draft');
  });

  it('is retried with the same photos and the same turn, so the reading already made is reused', async () => {
    const h = harness();
    const a = await h.arrive(1);
    h.orchestrator.respondToPhotos.mockRejectedValueOnce(new Error('database restarting'));
    await expect(h.service.collect(a.id)).rejects.toThrow('database restarting');
    expect(h.rows[0]).toMatchObject({ status: 'QUEUED', turnId: turnIdFor(a.id) });

    await h.service.collect(a.id);
    expect(h.orchestrator.respondToPhotos).toHaveBeenCalledTimes(2);
    expect(h.orchestrator.respondToPhotos.mock.calls[1]![2].turnId).toBe(turnIdFor(a.id));
    expect(h.outbox.queueReply).toHaveBeenCalledTimes(1);
    expect(h.rows[0]!.status).toBe('READ');
  });

  it('reads a photo the document menu already stored from storage, with no download from Meta and no read tick', async () => {
    const h = harness();
    await h.service.receive(link as never, conversation as never, { waMessageId: '', from: '919800000001', kind: 'image', storageKey: 'tenant-c1/whatsapp-intake/d1/source.jpg', mimeType: 'image/jpeg', caption: 'make a purchase order' });
    expect(h.adapter.markRead).not.toHaveBeenCalled();
    await h.service.collect(h.rows[0]!.id);
    expect(h.storage.readBuffer).toHaveBeenCalledWith('tenant-c1/whatsapp-intake/d1/source.jpg');
    expect(h.adapter.downloadMedia).not.toHaveBeenCalled();
    expect(h.orchestrator.respondToPhotos.mock.calls[0]![2]).toMatchObject({ caption: 'make a purchase order' });
  });

  it('reads only as many photos as one paper may have, and says what was left out', async () => {
    const h = harness();
    const rows = [];
    for (let i = 1; i <= 6; i += 1) rows.push(await h.arrive(i));
    await h.service.collect(rows[5]!.id);
    expect(h.orchestrator.respondToPhotos.mock.calls[0]![2].attachments).toHaveLength(4);
    expect(h.outbox.queueReply.mock.calls[0]![1].body).toContain('I read the first 4 photos. 2 more were left out');
    expect(h.rows.every((r) => r.status === 'READ')).toBe(true);
  });

  it('still says what was left out when the photos had to wait first', async () => {
    const h = harness();
    const rows = [];
    for (let i = 1; i <= 6; i += 1) rows.push(await h.arrive(i));
    h.orchestrator.busy.mockResolvedValueOnce(true);
    expect(await h.service.collect(rows[5]!.id, { mayWait: true })).toBe(true);
    await h.service.collect(rows[5]!.id, { mayWait: true });
    expect(h.orchestrator.respondToPhotos.mock.calls[0]![2].attachments).toHaveLength(4);
    expect(h.outbox.queueReply.mock.calls[0]![1].body).toContain('I read the first 4 photos. 2 more were left out');
  });

  it('tells the person plainly when a file cannot be downloaded, and does not read anything', async () => {
    const h = harness();
    const a = await h.arrive(1);
    h.adapter.downloadMedia.mockRejectedValueOnce(new MediaError('too_large', 'big'));
    await h.service.collect(a.id);
    expect(h.outbox.queueText.mock.calls[0]![1]).toContain('too large');
    expect(h.orchestrator.respondToPhotos).not.toHaveBeenCalled();
    expect(h.rows[0]!.status).toBe('FAILED');
  });

  it('lets a download that failed for any other reason be retried', async () => {
    const h = harness();
    const a = await h.arrive(1);
    h.adapter.downloadMedia.mockRejectedValueOnce(new Error('Meta timeout'));
    await expect(h.service.collect(a.id)).rejects.toThrow('Meta timeout');
    expect(h.outbox.queueText).not.toHaveBeenCalled();
  });

  it("quotes the inspector's refusal, but never an unexpected internal error", async () => {
    const h = harness();
    const a = await h.arrive(1);
    const spy = jest.spyOn(attachmentInspection, 'inspectPhotos').mockImplementationOnce(() => {
      throw new TypeError('Cannot read properties of undefined (reading buffer)');
    });
    try {
      await h.service.collect(a.id);
    } finally {
      spy.mockRestore();
    }
    expect(h.outbox.queueText.mock.calls[0]![1]).toContain('could not be read');
    expect(h.outbox.queueText.mock.calls[0]![1]).not.toContain('Cannot read properties');
    expect(h.rows[0]!.status).toBe('FAILED');
  });

  it('does nothing for a number that is no longer linked', async () => {
    const h = harness();
    const a = await h.arrive(1);
    link.status = ChannelLinkStatus.REVOKED as never;
    try {
      await h.service.collect(a.id);
    } finally {
      link.status = ChannelLinkStatus.ACTIVE;
    }
    expect(h.orchestrator.respondToPhotos).not.toHaveBeenCalled();
    expect(h.rows[0]!.status).toBe('FAILED');
  });
});

describe('photos that arrive while another question of the person is open', () => {
  it('are taken together and wait, with nothing downloaded and nothing said, and are read after it', async () => {
    const h = harness();
    await h.arrive(1, { caption: 'for Ravi' });
    const last = await h.arrive(2);
    h.orchestrator.busy.mockResolvedValue(true);
    expect(await h.service.collect(last.id, { mayWait: true })).toBe(true);
    // Its own turn does not count: a server that stopped in the middle left it open.
    expect(h.orchestrator.busy).toHaveBeenCalledWith('u1', turnIdFor(last.id));
    expect(h.rows.map(({ status, turnId }) => [status, turnId])).toEqual(Array(2).fill(['QUEUED', turnIdFor(last.id)]));
    for (const call of [h.adapter.downloadMedia, h.orchestrator.respondToPhotos, h.outbox.queueReply, h.outbox.queueText]) expect(call).not.toHaveBeenCalled();
    expect(await h.service.waitsStill(last.id)).toBe(true);

    // A photo sent meanwhile is a note of its own.
    const later = await h.arrive(3);
    h.orchestrator.busy.mockResolvedValue(false);
    expect(await h.service.waitsStill(last.id)).toBe(false);
    expect(await h.service.collect(last.id, { mayWait: true })).toBe(false);
    expect(h.orchestrator.respondToPhotos.mock.calls[0]![2]).toMatchObject({ caption: 'for Ravi', turnId: turnIdFor(last.id) });
    expect(h.orchestrator.respondToPhotos.mock.calls[0]![2].attachments).toHaveLength(2);
    expect(later.status).toBe('RECEIVED');
  });

  it('wait also when that question got in first, and after the long wait count as a try that failed', async () => {
    const h = harness();
    const photo = await h.arrive(1);
    h.orchestrator.respondToPhotos.mockResolvedValue({ body: 'Your previous question is still being answered.', action: { kind: 'none' }, readings: [], failed: false, busy: true });
    expect(await h.service.collect(photo.id, { mayWait: true })).toBe(true);
    await expect(h.service.collect(photo.id)).rejects.toThrow('another question of the person is still open');
    expect(h.outbox.queueReply).not.toHaveBeenCalled();
    expect(h.rows[0]!.status).toBe('QUEUED');
    await h.service.giveUp(photo.id);
    expect(h.outbox.queueText.mock.calls[0]![1]).toContain('Please send it again');
  });

  it('are not waited for when their message is gone', async () => {
    const h = harness();
    expect(await h.service.waitsStill('gone')).toBe(false);
    expect(h.orchestrator.busy).not.toHaveBeenCalled();
  });
});

describe('WhatsAppPhotoService.giveUp', () => {
  it('after the last try, tells the person once and frees the photos', async () => {
    const h = harness();
    const a = await h.arrive(1);
    h.orchestrator.respondToPhotos.mockRejectedValue(new Error('provider down'));
    await expect(h.service.collect(a.id)).rejects.toThrow();
    await h.service.giveUp(a.id);
    expect(h.rows[0]!.status).toBe('FAILED');
    expect(h.outbox.queueText).toHaveBeenCalledTimes(1);
    expect(h.outbox.queueText.mock.calls[0]![1]).toContain('Please send it again');
    // If another job has taken these photos by then, a late call says nothing more.
    h.rows[0]!.turnId = null;
    await h.service.giveUp(a.id);
    expect(h.outbox.queueText).toHaveBeenCalledTimes(1);
  });
});

describe('the reply as a WhatsApp message', () => {
  const reply = (action: PhotoReply['action']): PhotoReply => ({ body: 'text', action, readings: [{ number: 5, rendering: 'r' }], failed: false });

  it('offers Approve, Edit and Cancel for a draft that can be approved, and Edit and Cancel when something needs fixing', () => {
    expect(draftButtons(8, false).map((b) => b.id)).toEqual(['approve #8', 'edit #8', 'cancel #8']);
    expect(draftButtons(8, true).map((b) => b.id)).toEqual(['fill #8', 'edit #8', 'cancel #8']);
    expect(photoReplyToOutbound(reply({ kind: 'draft', taskNumber: 8, blocked: false }))).toMatchObject({ body: 'text', payload: { readings: [{ number: 5 }] }, buttons: [{ id: 'approve #8' }, { id: 'edit #8' }, { id: 'cancel #8' }] });
  });

  it('offers every paper it could be in one list (not three buttons), the likeliest first, each row tied to this reading', () => {
    const out = photoReplyToOutbound(reply({ kind: 'choose', reading: 5, suggested: ['customer_return', 'supplier_return'] }));
    expect(out.buttons).toBeUndefined();
    const rows = out.list!.rows;
    expect(rows.length).toBeLessThanOrEqual(10);
    expect(rows.slice(0, 2).map((r) => r.id)).toEqual(['reading 5 cret', 'reading 5 sret']);
    expect(rows.map((r) => r.id)).toEqual(expect.arrayContaining(['reading 5 po', 'reading 5 so', 'reading 5 gr', 'reading 5 gi', 'reading 5 products', 'reading 5 count']));
    expect(rows.every((r) => r.title.length <= 24 && (r.description ?? '').length <= 72 && r.id.length <= 200)).toBe(true);
    expect(out.list!.buttonText.length).toBeLessThanOrEqual(20);
  });

  it('is plain text otherwise, and adds what was left out', () => {
    expect(photoReplyToOutbound({ body: 'Blurred', action: { kind: 'none' }, readings: [], failed: false }, '2 more were left out')).toEqual({ body: 'Blurred\n\n2 more were left out' });
  });
});

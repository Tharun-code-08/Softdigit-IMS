import { createHmac } from 'crypto';
import { ChannelLinkStatus } from '@prisma/client';
import { WhatsAppWebhookController } from '../channels/whatsapp/whatsapp-webhook.controller';
import { ConversationService } from './conversation.service';
import { DraftChoiceService } from '../choices/draft-choice.service';
import { WhatsAppPhotoService } from './whatsapp-photos.service';
import type { PhotoReply } from '../ai/ai-orchestrator.service';

/**
 * Messages shaped exactly as Meta delivers them to the webhook (signed, batched), run through the real webhook
 * controller, the real conversation service and the real photo service. Only the database, the queue, the
 * download from Meta, and the AI are replaced.
 */

const PHONE = '919800000001';
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(32)]);
const link = { id: 'link-1', companyId: 'c1', userId: 'u1', status: ChannelLinkStatus.ACTIVE, phoneNumber: PHONE, channel: 'WHATSAPP' };
const conversation = { id: 'conv-1', companyId: 'c1', userChannelLinkId: 'link-1', userChannelLink: link, status: 'ACTIVE', summary: null };

type Row = Record<string, unknown> & { id: string; conversationId: string; createdAt: Date };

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

function metaImage(id: string, mediaId: string, caption?: string) {
  return { from: PHONE, id, timestamp: '1796976000', type: 'image', image: { id: mediaId, mime_type: 'image/jpeg', sha256: 'abc', ...(caption ? { caption } : {}) } };
}
const metaText = (id: string, body: string) => ({ from: PHONE, id, timestamp: '1796976005', type: 'text', text: { body } });
const metaButton = (id: string, buttonId: string) => ({ from: PHONE, id, timestamp: '1796976010', type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: buttonId, title: 'Approve' } } });

function harness(opts: { reply?: Partial<PhotoReply>; listFix?: (text: string) => unknown; pending?: { taskNumber: number } | null; lastReply?: string; withChoices?: (tasks: { findPending: jest.Mock }) => DraftChoiceService } = {}) {
  const rows: Row[] = [];
  let seq = 0;
  let clock = Date.now() - 60_000;
  const prisma = {
    agentTask: { findFirst: jest.fn().mockResolvedValue(null) },
    message: {
      // Only asked for the last reply sent.
      findFirst: jest.fn(async () => (opts.lastReply ? { body: opts.lastReply } : null)),
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `m${++seq}`, createdAt: new Date((clock += 500)), turnId: null, type: 'text', ...data } as unknown as Row;
        rows.push(row);
        return row;
      }),
      findUnique: jest.fn(async ({ where }: { where: Record<string, string> }) => {
        const row = rows.find((r) => (where.id ? r.id === where.id : r.waMessageId === where.waMessageId));
        return row ? { ...row, conversation } : null;
      }),
      findMany: jest.fn(async ({ where }: { where: Record<string, unknown> }) => rows.filter((r) => matches(r, where)).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))),
      count: jest.fn(async ({ where }: { where: Record<string, unknown> }) => rows.filter((r) => matches(r, where)).length),
      updateMany: jest.fn(async ({ where, data }: { where: Record<string, unknown>; data: Record<string, unknown> }) => {
        const hit = rows.filter((r) => matches(r, where));
        hit.forEach((r) => Object.assign(r, data));
        return { count: hit.length };
      }),
      update: jest.fn(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => Object.assign(rows.find((r) => r.id === where.id)!, data)),
    },
    userChannelLink: { findUnique: jest.fn().mockResolvedValue(link) },
    conversation: { findFirst: jest.fn().mockResolvedValue(conversation), create: jest.fn(), update: jest.fn().mockResolvedValue(conversation) },
    $executeRaw: jest.fn().mockResolvedValue(0),
    $transaction: jest.fn(((arg: unknown) => (typeof arg === 'function' ? (arg as (tx: unknown) => unknown)(prisma) : Promise.all(arg as Promise<unknown>[]))) as never),
  };
  const jobs: Array<{ messageId: string }> = [];
  const queue = { add: jest.fn(async (_name: string, data: { messageId: string }) => void jobs.push(data)) };
  const adapter = { markRead: jest.fn().mockResolvedValue(undefined), downloadMedia: jest.fn().mockResolvedValue({ buffer: jpeg, mimeType: 'image/jpeg' }), isConfigured: () => false };
  const draft: PhotoReply = { body: 'Draft #8: 3 items for Ravi Traders', action: { kind: 'draft', taskNumber: 8, blocked: false }, readings: [{ number: 41, rendering: '[Photo reading #41]' }], failed: false, ...opts.reply } as PhotoReply;
  const orchestrator = { respondToPhotos: jest.fn().mockResolvedValue(draft), respond: jest.fn().mockResolvedValue('AI answer'), busy: jest.fn().mockResolvedValue(false), switchedOff: jest.fn().mockResolvedValue(false) };
  const outbox = { queueReply: jest.fn().mockResolvedValue(undefined), queueText: jest.fn().mockResolvedValue(undefined) };
  const links = { touchLastSeen: jest.fn().mockResolvedValue(undefined) };
  const config = { get: (k: string) => ({ WHATSAPP_APP_SECRET: 'secret', WHATSAPP_PHONE_NUMBER_ID: '111', PUBLIC_WEB_URL: 'https://app.example.com' })[k] };
  const photos = new WhatsAppPhotoService(prisma as never, config as never, adapter as never, orchestrator as never, { maxPhotos: () => 4 } as never, outbox as never, links as never, queue as never, { readBuffer: jest.fn().mockResolvedValue(jpeg) } as never);
  const tasks = { findPending: jest.fn().mockResolvedValue(opts.pending ?? null) };
  const taskFlow = { decide: jest.fn().mockResolvedValue(null), pendingReminder: jest.fn() };
  const listDrafts = { handle: jest.fn(async (_l: unknown, _c: unknown, text: string) => opts.listFix?.(text) ?? null) };
  const conversations = new ConversationService(
    prisma as never, links as never, { resolveButtonId: (t: string) => t, match: () => null } as never, orchestrator as never, tasks as never, taskFlow as never,
    { detect: () => null } as never, { maybeSummarize: jest.fn().mockResolvedValue(undefined) } as never, adapter as never, {} as never, { detect: () => false } as never,
    outbox as never, photos as never, listDrafts as never,
    null, null, null, null, opts.withChoices?.(tasks) ?? null,
  );
  const controller = new WhatsAppWebhookController(config as never, conversations);
  /** Delivers one webhook call the way Meta sends it: signed, one or several messages in it. */
  const deliver = (...messages: unknown[]) => {
    const body = { object: 'whatsapp_business_account', entry: [{ id: 'WABA', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: '111', display_phone_number: '15550001111' }, contacts: [{ wa_id: PHONE }], messages } }] }] };
    const raw = Buffer.from(JSON.stringify(body));
    return controller.receive({ rawBody: raw, body } as never, `sha256=${createHmac('sha256', 'secret').update(raw).digest('hex')}`);
  };
  /** Runs queued jobs as the worker would. */
  const runJobs = async () => {
    while (jobs.length) await photos.collect(jobs.shift()!.messageId);
  };
  const settle = () => new Promise((r) => setTimeout(r, 30));
  return { deliver, runJobs, settle, rows, prisma, adapter, orchestrator, outbox, listDrafts, queue, jobs, photos, tasks };
}

describe('recorded WhatsApp messages', () => {
  it('an album of three photos with a typed note is one reading, one charge and one reply', async () => {
    const h = harness();
    await h.deliver(metaImage('wamid.A1', 'M1', 'for Ravi'));
    await h.deliver(metaImage('wamid.A2', 'M2'));
    await h.deliver(metaImage('wamid.A3', 'M3'));
    await h.deliver(metaText('wamid.T1', 'make a PO'));
    await h.settle();
    // Nothing is read in the webhook: three delayed jobs, and the typed words are held as the note.
    expect(h.orchestrator.respondToPhotos).not.toHaveBeenCalled();
    expect(h.orchestrator.respond).not.toHaveBeenCalled();
    expect(h.queue.add).toHaveBeenCalledTimes(3);

    await h.runJobs();
    expect(h.orchestrator.respondToPhotos).toHaveBeenCalledTimes(1);
    const [, , input] = h.orchestrator.respondToPhotos.mock.calls[0]!;
    expect(input.attachments).toHaveLength(3);
    expect(input.caption).toBe('for Ravi\nmake a PO');
    expect(h.adapter.markRead).toHaveBeenCalledWith('wamid.A3', { typing: true });
    expect(h.outbox.queueReply).toHaveBeenCalledTimes(1);
    const out = h.outbox.queueReply.mock.calls[0]![1];
    expect(out.buttons.map((b: { id: string }) => b.id)).toEqual(['approve #8', 'edit #8', 'cancel #8']);
    expect(out.body).toContain('Edit it on the web: https://app.example.com/?assistant=conv-1');
  });

  it('Meta delivering the same photo twice is read once', async () => {
    const h = harness();
    await h.deliver(metaImage('wamid.D1', 'M1'));
    await h.deliver(metaImage('wamid.D1', 'M1'));
    await h.runJobs();
    expect(h.rows.filter((r) => r.type === 'image')).toHaveLength(1);
    expect(h.orchestrator.respondToPhotos).toHaveBeenCalledTimes(1);
  });

  it('a photo and a text in one batch both arrive, in order', async () => {
    const h = harness();
    await h.deliver(metaImage('wamid.B1', 'M1'), metaText('wamid.B2', 'for Ravi'));
    await h.runJobs();
    const [, , input] = h.orchestrator.respondToPhotos.mock.calls[0]!;
    expect(input.caption).toBe('for Ravi');
  });

  it('a failed first attempt is retried: the same turn, one reply', async () => {
    const h = harness();
    h.orchestrator.respondToPhotos.mockRejectedValueOnce(new Error('provider crashed'));
    await h.deliver(metaImage('wamid.R1', 'M1'));
    const job = h.jobs.shift()!;
    await expect(h.photos.collect(job.messageId)).rejects.toThrow('provider crashed');
    expect(h.outbox.queueReply).not.toHaveBeenCalled();
    await h.photos.collect(job.messageId);
    expect(h.outbox.queueReply).toHaveBeenCalledTimes(1);
    const turns = h.orchestrator.respondToPhotos.mock.calls.map((c) => c[2].turnId);
    expect(new Set(turns).size).toBe(1);
  });

  it('a correction in plain words is answered with no AI call', async () => {
    const h = harness({ pending: { taskNumber: 8 }, listFix: (t) => (/^3 qty 20$/i.test(t) ? { body: 'Line 3 is now qty 20.', buttons: [{ id: 'approve #8', title: 'Approve' }] } : null) });
    await h.deliver(metaText('wamid.C1', '3 qty 20'));
    await h.settle();
    expect(h.listDrafts.handle).toHaveBeenCalled();
    expect(h.orchestrator.respond).not.toHaveBeenCalled();
    expect(h.orchestrator.respondToPhotos).not.toHaveBeenCalled();
    expect(h.outbox.queueReply.mock.calls[0]![1].body).toBe('Line 3 is now qty 20.');
  });

  it('an Approve tap is treated as a decision, not as the note of waiting photos', async () => {
    const h = harness({ pending: { taskNumber: 8 } });
    await h.deliver(metaImage('wamid.P1', 'M1'));
    await h.deliver(metaButton('wamid.P2', 'approve #8'));
    await h.settle();
    // The tap went through the normal turn (not held as a caption).
    expect(h.rows.find((r) => r.waMessageId === 'wamid.P2')?.type).toBe('text');
  });

  it('"approve" with nothing waiting is answered here, not by the AI, and offers no Approve button', async () => {
    const h = harness({});
    await h.deliver(metaText('wamid.N1', 'approve'));
    await h.settle();
    expect(h.orchestrator.respond).not.toHaveBeenCalled();
    const reply = h.outbox.queueReply.mock.calls[0]![1];
    expect(reply.body).toMatch(/nothing waiting/i);
    expect(reply.buttons.map((b: { id: string }) => b.id)).not.toContain('approve');
  });

  it('"yes" with nothing waiting goes to the AI, which may have asked a question', async () => {
    const h = harness({});
    await h.deliver(metaText('wamid.N4', 'yes'));
    await h.settle();
    expect(h.orchestrator.respond).toHaveBeenCalledTimes(1);
  });

  it.each(['approve all', 'Approve task 23', 'yes approve'])('"%s" with nothing waiting never reaches the AI', async (text) => {
    const h = harness({});
    await h.deliver(metaText('wamid.N5', text));
    await h.settle();
    expect(h.orchestrator.respond).not.toHaveBeenCalled();
    expect(h.outbox.queueReply.mock.calls[0]![1].body).toMatch(/nothing waiting.*nothing was added/i);
  });

  it('"yes" to an approval that no draft stands behind is answered here', async () => {
    const h = harness({ lastReply: 'Here are the 57 items. Reply *approve* to add them.' });
    await h.deliver(metaText('wamid.N6', 'yes'));
    await h.settle();
    expect(h.orchestrator.respond).not.toHaveBeenCalled();
    expect(h.outbox.queueReply.mock.calls[0]![1].body).toMatch(/nothing was added/i);
  });

  it('a draft an AI turn made with its storage location still to choose gets no Approve button', async () => {
    const h = harness({});
    const payload = { reading: true, action: 'add_products', lines: [{ index: 1, name: 'Soap', isNew: true, productId: null, removed: false, sellingPrice: 30, doubts: [] }], asks: [{ field: 'location', question: 'Where?', options: [{ id: 'A', label: 'A' }], chosen: null }] };
    h.tasks.findPending.mockResolvedValueOnce(null).mockResolvedValue({ taskNumber: 9, payload });
    await h.deliver(metaText('wamid.N7', 'add soap at 30'));
    await h.settle();
    const ids = h.outbox.queueReply.mock.calls[0]![1].buttons.map((b: { id: string }) => b.id);
    expect(ids.join()).not.toContain('approve');
    expect(ids.join()).toContain('#9');
  });

  it('a product draft is completed by a tap and a typed price, and only then can be approved', async () => {
    const task = {
      id: 't1', type: 'catalog.create_product', taskNumber: 12, companyId: 'c1', summary: 'New product draft',
      payload: { sellingPrice: null as number | null, asks: [{ field: 'location', question: 'Which storage location?', options: [{ id: 'a', label: 'Rack A' }, { id: 'b', label: 'Back' }], chosen: null as unknown }] },
    };
    const catalog = {
      fillProductDraft: jest.fn(async (_u: unknown, _t: unknown, field: string, value: string | number) => {
        if (field === 'price') task.payload.sellingPrice = Number(value);
        else task.payload.asks[0]!.chosen = { id: value };
      }),
    };
    const h = harness({ withChoices: (tasks) => new DraftChoiceService({ buildRequestUser: jest.fn().mockResolvedValue({ id: 'u1' }) } as never, tasks as never, {} as never, catalog as never, { isAvailable: () => false } as never) });
    // Nothing waits until the AI turn has drafted.
    h.tasks.findPending.mockResolvedValueOnce(null).mockResolvedValue(task);
    const lastIds = () => h.outbox.queueReply.mock.calls.at(-1)![1].buttons.map((b: { id: string }) => b.id);

    await h.deliver(metaText('wamid.K1', 'add rice'));
    await h.settle();
    expect(lastIds()).toEqual(['pick #12 location a', 'pick #12 location b', 'cancel #12']);

    await h.deliver(metaButton('wamid.K2', 'pick #12 location a'));
    await h.settle();
    expect(h.outbox.queueReply.mock.calls.at(-1)![1].body).toContain('selling price');
    expect(lastIds()).toEqual(['cancel #12']);

    await h.deliver(metaText('wamid.K3', '45'));
    await h.settle();
    expect(lastIds()).toEqual(['approve #12', 'cancel #12']);
    expect(h.orchestrator.respond).toHaveBeenCalledTimes(1);
  });

  it('an AI answer that talks about drafts gets no Approve / Cancel when no draft is waiting', async () => {
    const h = harness({});
    h.orchestrator.respond.mockResolvedValue('To create a product, tell me its name. I will draft it for you to approve or cancel.');
    await h.deliver(metaText('wamid.N2', 'products need to add'));
    await h.settle();
    const reply = h.outbox.queueReply.mock.calls[0]![1];
    expect((reply.buttons ?? []).some((b: { id: string }) => /approve|cancel/.test(b.id))).toBe(false);
  });

  it('a message sent while the last question is being answered waits for it instead of being turned away', async () => {
    const h = harness({});
    h.orchestrator.busy.mockResolvedValueOnce(true).mockResolvedValue(false);
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate'] });
    try {
      await h.deliver(metaText('wamid.N3', 'stock of rice'));
      await jest.advanceTimersByTimeAsync(2_500);
    } finally {
      jest.useRealTimers();
    }
    await h.settle();
    expect(h.orchestrator.busy).toHaveBeenCalledTimes(2);
    expect(h.orchestrator.respond).toHaveBeenCalledTimes(1);
  });

  it('a message with a bad signature is refused and nothing is saved', async () => {
    const h = harness();
    const body = { object: 'whatsapp_business_account', entry: [] };
    await expect(h['deliver'] && (async () => {
      const raw = Buffer.from(JSON.stringify(body));
      const controller = new WhatsAppWebhookController({ get: () => 'secret' } as never, {} as never);
      return controller.receive({ rawBody: raw, body } as never, 'sha256=00');
    })()).rejects.toThrow('Invalid webhook signature');
    expect(h.rows).toHaveLength(0);
  });
});

import { MOBILE_APP_CLIENT } from '@/common/auth/app-session';
import { RequestContextStore } from '@/common/context/request-context';
import type { InAppStream } from '../ai/ai-orchestrator.service';
import { AssistantTurnService, NotAnsweredYet, STOPPED_WITH_DRAFT } from './assistant-turn.service';
import { TurnStopService } from './turn-stop.service';

const user = { id: 'u1', companyId: 'c1' } as never;
const key = '6f1c2f9e-0a41-4f6a-9d2b-3c1d5e7a8b90';

const INVOICE = '/invoices/0b6a2c1e-7d4f-4a2b-9c3d-1e2f3a4b5c6d';

function build(dropped: { taskNumber: number; type: string } | null = null, turn: Record<string, unknown> = {}) {
  const userMessage = { id: 'm1', createdAt: '2027-01-01T00:00:00.000Z' };
  const chats = {
    beginTurn: jest.fn().mockResolvedValue({ state: 'new', chat: { id: 'chat-1', title: 'PO' }, turnId: 'turn-1', userMessage, ...turn }),
    history: jest.fn().mockResolvedValue([]),
    finishTurn: jest.fn(async (_user: unknown, input: { text: string; payload?: unknown }) => ({ id: 'm2', text: input.text })),
  };
  const orchestrator = { respondInApp: jest.fn().mockResolvedValue({ status: 'ok', reply: 'Drafted.' }) };
  const guard = { inCooldown: jest.fn().mockResolvedValue(false), strike: jest.fn() };
  const drafts = {
    waiting: jest.fn().mockResolvedValue({ id: 'old', type: 'purchase.create_po', taskNumber: 12, chatId: 'chat-0' }),
    replacedSince: jest.fn().mockResolvedValue(dropped),
    pending: jest.fn().mockResolvedValue(null),
  };
  const allowance = { view: jest.fn().mockResolvedValue({ percent: 1 }) };
  const progress = { set: jest.fn().mockResolvedValue(undefined), label: jest.fn().mockResolvedValue(undefined) };
  const stops = new TurnStopService();
  const service = new AssistantTurnService(chats as never, orchestrator as never, guard as never, drafts as never, allowance as never, progress as never, stops);
  return { service, chats, drafts, orchestrator, progress, stops };
}

const ask = (service: AssistantTurnService) => service.ask(user, { clientKey: key, message: 'make a PO' });
const fromPhone = <T>(run: () => Promise<T>) => RequestContextStore.run({ requestId: 'r1', client: MOBILE_APP_CLIENT }, run);

describe('a question whose draft drops an earlier one', () => {
  const dropped = { taskNumber: 12, type: 'purchase.create_po' };

  it('says which draft, and in the phone app says it in the reply too', async () => {
    const h = build(dropped);
    const out = await fromPhone(() => ask(h.service));
    expect(out.replacedDraft).toEqual(dropped);
    expect(out.message).toMatchObject({ text: 'Drafted.\n\nThis replaces draft #12, which can no longer be approved.' });
    expect(h.drafts.replacedSince).toHaveBeenCalledWith(expect.objectContaining({ id: 'old' }), undefined);
  });

  it('leaves the website reply as it was', async () => {
    const out = await ask(build(dropped).service);
    expect(out.replacedDraft).toEqual(dropped);
    expect(out.message).toMatchObject({ text: 'Drafted.' });
  });

  it('says nothing when the earlier draft still stands', async () => {
    const out = await fromPhone(() => ask(build(null).service));
    expect(out).not.toHaveProperty('replacedDraft');
    expect(out.message).toMatchObject({ text: 'Drafted.' });
  });

  it('still answers when the waiting draft cannot be looked up', async () => {
    const h = build(dropped);
    h.drafts.waiting.mockRejectedValue(new Error('down'));
    const out = await fromPhone(() => ask(h.service));
    expect(out).not.toHaveProperty('replacedDraft');
    expect(out.status).toBe('ok');
  });
});

describe('the page a question is asked on', () => {
  const askOn = (service: AssistantTurnService, page?: string) => service.ask(user, { clientKey: key, message: 'is this overdue?', page });
  const options = (h: ReturnType<typeof build>) => h.orchestrator.respondInApp.mock.calls[0][5];

  it('is kept without its query, and not at all when it is no page of the app', async () => {
    const h = build();
    await askOn(h.service, `${INVOICE}?from=secret-name`);
    await askOn(h.service, '/admin/anything');
    expect(h.chats.beginTurn.mock.calls.map(([, input]) => input.page)).toEqual([INVOICE, undefined]);
  });

  it('tells the model which record it is, and that no stored answer fits', async () => {
    const h = build(null, { page: INVOICE });
    await askOn(h.service, INVOICE);
    expect(options(h)).toMatchObject({ pageNote: expect.stringContaining('one invoice'), aboutRecord: true });
    const list = build(null, { page: '/invoices' });
    await askOn(list.service, '/invoices');
    expect(options(list)).toMatchObject({ pageNote: expect.stringContaining('the Invoices page') });
    expect(options(list)).not.toHaveProperty('aboutRecord');
  });

  it('is the kept one when the question is asked again, and not the one that is open now', async () => {
    const h = build(null, { state: 'retry', page: INVOICE });
    await askOn(h.service, '/purchase-orders');
    expect(options(h).pageNote).toContain('one invoice');
    const without = build(null, { state: 'retry' });
    await askOn(without.service, INVOICE);
    expect(options(without)).not.toHaveProperty('pageNote');
  });

  it('goes along with a photo too', async () => {
    const h = build(null, { page: INVOICE });
    const photo = { kind: 'image' as const, mediaType: 'image/jpeg' as const, data: '', name: 'bill.jpg' };
    await h.service.askAboutDocument(user, { clientKey: key, note: '', fileName: 'bill.jpg', attachments: [photo], prompt: 'Read this document.', page: `${INVOICE}#lines` });
    expect(h.chats.beginTurn).toHaveBeenCalledWith(user, expect.objectContaining({ page: INVOICE }));
    expect(options(h)).toMatchObject({ caption: '', pageNote: expect.stringContaining('one invoice') });
  });
});

describe('a question whose reply is given whole', () => {
  const answering = (h: ReturnType<typeof build>, run: (stream: InAppStream) => Promise<unknown>) =>
    h.orchestrator.respondInApp.mockImplementation((...args: unknown[]) => run((args[5] as { stream: InAppStream }).stream));

  it('notes its steps one after the other, and asks for no streamed text', async () => {
    const h = build();
    answering(h, async (stream) => {
      expect(stream).not.toHaveProperty('onText');
      stream.onStatus('Checking purchase orders…');
      stream.onStatus('Opening the record…');
      return { status: 'ok', reply: 'PO-12 came in full.' };
    });
    expect((await ask(h.service)).status).toBe('ok');
    await new Promise((resolve) => setImmediate(resolve));
    expect(h.progress.set).toHaveBeenCalledWith('turn-1', { step: 'working' });
    expect(h.progress.label.mock.calls).toEqual([['turn-1', 'Checking purchase orders…', 'question'], ['turn-1', 'Opening the record…', 'question']]);
  });

  it('can be stopped while it is answered, and is kept as stopped with nothing said', async () => {
    const h = build();
    answering(h, async (stream) => {
      expect(h.stops.stop('turn-1')).toBe(true);
      expect(stream.signal.aborted).toBe(true);
      return { status: 'stopped', reply: '' };
    });
    expect(await ask(h.service)).toMatchObject({ status: 'stopped', userMessage: { outcome: 'stopped' } });
    expect(h.chats.finishTurn).toHaveBeenCalledWith(user, expect.objectContaining({ text: '', outcome: 'STOPPED' }));
    expect(h.stops.stop('turn-1')).toBe(false);
  });

  it('says that the draft it had already made is there, and which one that replaces', async () => {
    const h = build({ taskNumber: 12, type: 'purchase.create_po' });
    h.orchestrator.respondInApp.mockResolvedValue({ status: 'stopped', reply: '', drafted: true });
    const out = await fromPhone(() => ask(h.service));
    expect(out.message).toMatchObject({ text: `${STOPPED_WITH_DRAFT}\n\nThis replaces draft #12, which can no longer be approved.` });
  });

  it('is no longer running after a failure either', async () => {
    const h = build();
    h.chats.finishTurn.mockRejectedValue(new Error('down'));
    await expect(ask(h.service)).rejects.toThrow('down');
    expect(h.stops.isRunning('turn-1')).toBe(false);
  });

  it('says why there is no answer', async () => {
    const h = build();
    h.orchestrator.respondInApp.mockResolvedValue({ status: 'failure', reply: 'Later.', reason: 'busy' });
    expect(await ask(h.service)).toMatchObject({ status: 'failure', reason: 'busy' });
    h.orchestrator.respondInApp.mockRejectedValue(new Error('down'));
    expect(await ask(h.service)).toMatchObject({ status: 'failure', reason: 'unavailable' });
    expect(await ask(build().service)).not.toHaveProperty('reason');
  });
});

describe('a streamed question', () => {
  const streamOf = (signal: AbortSignal) => ({ onText: jest.fn(), onStatus: jest.fn(), onReset: jest.fn(), signal, progressive: true });
  const begun = { turn: { state: 'new', chat: { id: 'chat-1', title: 'PO' }, turnId: 'turn-1', userMessage: { id: 'm1', createdAt: '2027-01-01T00:00:00.000Z' } }, chat: { id: 'chat-1', title: 'PO' }, text: 'sales?' } as never;

  it('ends when its connection closes, and by the stop call, and notes no steps', async () => {
    for (const how of ['closed', 'stopped'] as const) {
      const h = build();
      const connection = new AbortController();
      let given: InAppStream | undefined;
      h.orchestrator.respondInApp.mockImplementation(async (...args: unknown[]) => {
        given = (args[5] as { stream: InAppStream }).stream;
        if (how === 'closed') connection.abort();
        else h.stops.stop('turn-1');
        return { status: 'stopped', reply: '', drafted: true };
      });
      const out = await h.service.complete(user, begun, streamOf(connection.signal));
      expect(given?.signal.aborted).toBe(true);
      expect(given?.onText).toBeDefined();
      // What the website shows after Stop stays as it was.
      expect(out.message).toMatchObject({ text: '' });
      expect(h.progress.set).not.toHaveBeenCalled();
    }
  });
});

describe('a paper', () => {
  const photo = { kind: 'image' as const, mediaType: 'image/jpeg' as const, data: '', name: 'bill.jpg' };
  const paper = { note: '', attachments: [photo], prompt: 'Read this document.' };
  const waiting = { state: 'retry', chat: { id: 'chat-1', title: 'PO' }, turnId: 'turn-1', userMessage: { id: 'm1', createdAt: '2027-01-01T00:00:00.000Z' } } as never;
  const failing = (h: ReturnType<typeof build>, reason: string) => h.orchestrator.respondInApp.mockResolvedValue({ status: 'failure', reply: 'Not read.', reason });

  it('is not stopped, and its step gets the words once the answer is written', async () => {
    const h = build();
    h.orchestrator.respondInApp.mockImplementation(async (...args: unknown[]) => {
      (args[5] as { stream: InAppStream }).stream.onStatus('Reading the photo…');
      expect([h.stops.isRunning('turn-1'), h.stops.stop('turn-1')]).toEqual([true, false]);
      return { status: 'ok', reply: 'Read.' };
    });
    await h.service.askAboutDocument(user, { clientKey: key, fileName: 'bill.jpg', ...paper });
    await new Promise((resolve) => setImmediate(resolve));
    expect(h.progress.set).not.toHaveBeenCalled();
    expect(h.progress.label).toHaveBeenCalledWith('turn-1', 'Reading the photo…', 'photo');
  });

  it('sent while it is still being read is refused with the chat it is in', async () => {
    const h = build(null, { state: 'in_progress' });
    await expect(h.service.askAboutDocument(user, { clientKey: key, fileName: 'bill.jpg', ...paper })).rejects.toMatchObject({ response: { code: 'TURN_IN_PROGRESS', chatId: 'chat-1' } });
    expect(h.orchestrator.respondInApp).not.toHaveBeenCalled();
  });

  it.each(['busy', 'unavailable'])('leaves the question waiting after a failure that may mend, while a try is left: %s', async (reason) => {
    const h = build();
    failing(h, reason);
    await expect(h.service.completeDocument(user, waiting, paper, { lastTry: false })).rejects.toBeInstanceOf(NotAnsweredYet);
    expect(h.chats.finishTurn).not.toHaveBeenCalled();
    expect(h.stops.isRunning('turn-1')).toBe(false);
    expect(await h.service.completeDocument(user, waiting, paper, { lastTry: true })).toMatchObject({ status: 'failure', reason });
    expect(h.chats.finishTurn).toHaveBeenCalledWith(user, expect.objectContaining({ outcome: 'FAILED', onlyIfPending: true }));
  });

  it('leaves the question waiting also at the last try while another question of the person is open and the job may wait', async () => {
    const h = build();
    failing(h, 'busy');
    await expect(h.service.completeDocument(user, waiting, paper, { lastTry: true, mayWait: true })).rejects.toMatchObject({ reason: 'busy' });
    expect(h.chats.finishTurn).not.toHaveBeenCalled();
    failing(h, 'unavailable');
    expect(await h.service.completeDocument(user, waiting, paper, { lastTry: true, mayWait: true })).toMatchObject({ status: 'failure', reason: 'unavailable' });
  });

  it('says whether it was read, which its answer alone does not', async () => {
    const readings = [{ number: 7, rendering: 'Sugar 10 bag' }];
    const readOf = async (result: Record<string, unknown>) => {
      const h = build();
      h.orchestrator.respondInApp.mockResolvedValue(result);
      return (await h.service.completeDocument(user, waiting, paper, { lastTry: true })).paperRead;
    };
    expect(await readOf({ status: 'ok', reply: 'Read.', readings })).toBe(true);
    expect(await readOf({ status: 'quota_reached', reply: 'I read it, but your allowance is used up.', readings })).toBe(true);
    expect(await readOf({ status: 'ok', reply: 'That note is too long.' })).toBeUndefined();
    expect(await readOf({ status: 'failure', reply: 'Not just now.', reason: 'unavailable', readings })).toBeUndefined();
  });

  it('that could not be read was paid for, and is answered at the first try', async () => {
    const h = build();
    failing(h, 'unreadable');
    expect(await h.service.completeDocument(user, waiting, paper, { lastTry: false })).toMatchObject({ status: 'failure', reason: 'unreadable' });
    expect(h.orchestrator.respondInApp).toHaveBeenCalledTimes(1);
  });

  it('read by a job takes over what its earlier try left, and does not tell of a draft that only that try made', async () => {
    const h = build({ taskNumber: 12, type: 'purchase.create_po' });
    await h.service.completeDocument(user, waiting, paper, { lastTry: true });
    expect(h.orchestrator.respondInApp.mock.calls[0][5]).toMatchObject({ turnId: 'turn-1', resumes: true });
    expect(h.drafts.replacedSince).toHaveBeenCalledWith(expect.objectContaining({ id: 'old' }), 'turn-1');
  });
});

describe('what is kept beside an answer', () => {
  const records = [{ kind: 'invoice', id: 'i1', number: 'INV-1' }];
  const readings = [{ number: 7, rendering: 'Sugar 10 bag' }];
  const keptFor = async (result: Record<string, unknown>) => {
    const h = build();
    h.orchestrator.respondInApp.mockResolvedValue({ status: 'ok', reply: 'INV-1 is paid.', ...result });
    await ask(h.service);
    return h.chats.finishTurn.mock.calls[0][1].payload;
  };

  it('is what was read, the records it names and where it came from, whichever there are', async () => {
    expect(await keptFor({ records })).toEqual({ records });
    expect(await keptFor({ records, readings })).toEqual({ records, readings });
    expect(await keptFor({ instant: true, cacheEntryId: 'a1' })).toEqual({ instant: true, cacheEntryId: 'a1' });
    expect(await keptFor({})).toBeUndefined();
  });
});

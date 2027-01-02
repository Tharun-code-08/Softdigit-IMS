import type { RequestUser } from '@/common/types/request-user';
import { clearSuspensionCache } from '@/common/auth/company-suspension';
import { RequestContextStore } from '@/common/context/request-context';
import { NotAnsweredYet } from './assistant-turn.service';
import { DRAFT_REMINDER_JOB, PAPER_CLEAN_JOB, PAPER_JOB, PAPER_NOT_READ, PaperReadingService } from './paper-reading.service';
import { TurnStopService } from './turn-stop.service';

const mockPersonIn = jest.fn();
jest.mock('@/common/auth/membership-resolver', () => ({ resolveRequestUser: (...args: unknown[]) => mockPersonIn(...args) }));

const user = { id: 'u1', companyId: 'c1', shopId: 's2', role: 'PURCHASE_MANAGER' } as RequestUser;
/** The person as they are found when the job runs: at home in s1, and allowed in s2 too. */
const found = { id: 'u1', email: 'a@x.test', companyId: 'c1', shopId: 's1', role: 'PURCHASE_MANAGER', tenantShopIds: ['s1', 's2', 's3'], accessibleShopIds: ['s1', 's2'], permissions: [] };

const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const chat = { id: 'chat-1', title: 'PO', linkId: 'link-1', deletedAt: null };
const message = (askedAt = ago(0)) => ({ id: 'm1', createdAt: askedAt, outcome: 'pending' });
const photo = { kind: 'image', mediaType: 'image/jpeg', data: '', name: 'bill.jpg' };
const input = { clientKey: 'key-1', note: 'make a PO', fileName: 'bill.jpg', attachments: [photo], prompt: 'make a PO' } as never;
const kept = (over: Record<string, unknown> = {}) => ({ attempt: 'a1', keys: ['k1'], names: ['bill.jpg'], note: 'make a PO', shopId: 's2', client: 'mobile-app', ...over });
const answer = (over: Record<string, unknown> = {}) => ({ status: 'ok', chat: { id: 'chat-1', title: 'PO' }, turnId: 't1', userMessage: message(), message: { id: 'm2', text: 'Read.' }, draft: null, paperRead: true, ...over });
const draft = { id: 'task-1', type: 'reading.po', taskNumber: 421, status: 'WAITING_APPROVAL' };

function build() {
  const jobs = new Map<string, string>();
  const queue = {
    add: jest.fn(async (_name: string, _data: unknown, opts: { jobId: string }): Promise<void> => {
      jobs.set(opts.jobId, 'waiting');
    }),
    getJob: jest.fn(async (id: string) => (jobs.has(id) ? { getState: async () => jobs.get(id) } : undefined)),
  };
  const prisma = {
    user: { findUnique: jest.fn().mockResolvedValue({ id: 'u1', isActive: true, deletedAt: null }) },
    company: { findUnique: jest.fn().mockResolvedValue({ suspendedAt: null, isActive: true }) },
    agentTask: { count: jest.fn().mockResolvedValue(1), findFirst: jest.fn().mockResolvedValue(null) },
    tenantRegionalSettings: { findUnique: jest.fn().mockResolvedValue({ timeZone: 'Asia/Kolkata' }) },
  };
  const turns = {
    beginDocument: jest.fn().mockResolvedValue({ state: 'new', chat, turnId: 't1', userMessage: message() }),
    completeDocument: jest.fn().mockResolvedValue(answer()),
  };
  const chats = { endUnanswered: jest.fn().mockResolvedValue(true) };
  const papers = {
    claim: jest.fn().mockResolvedValue(true),
    restartClock: jest.fn().mockResolvedValue(true),
    find: jest.fn().mockResolvedValue({ turn: { state: 'retry', chat, turnId: 't1', userMessage: message() }, paper: kept(), userId: 'u1' }),
  };
  const pages = {
    keysFor: jest.fn((_company: string, attempt: string) => [`pages-of-${attempt}`]),
    keep: jest.fn().mockResolvedValue(undefined),
    read: jest.fn().mockResolvedValue([photo]),
    remove: jest.fn().mockResolvedValue(true),
  };
  const notices = { paperRead: jest.fn().mockResolvedValue(undefined), draftWaiting: jest.fn().mockResolvedValue(undefined) };
  const allowance = { turnInProgress: jest.fn().mockResolvedValue(false) };
  const stops = new TurnStopService();
  const subscriptions = { writeBlockReason: jest.fn().mockResolvedValue(null) };
  const service = new PaperReadingService(prisma as never, turns as never, chats as never, papers as never, pages as never, notices as never, allowance as never, stops, subscriptions as never, queue as never);
  const added = (name: string) => queue.add.mock.calls.filter(([added]) => added === name);
  return { service, jobs, queue, prisma, turns, chats, papers, pages, notices, allowance, stops, subscriptions, added };
}
const whom = { userId: 'u1', companyId: 'c1', chatId: 'chat-1' };

beforeEach(() => {
  clearSuspensionCache();
  mockPersonIn.mockReset().mockResolvedValue(found);
});

describe('a paper sent to be read later', () => {
  it('is answered at once: its pages are stored, and one job has it', async () => {
    const h = build();
    const out = await RequestContextStore.run({ requestId: 'r1', client: 'mobile-app' }, () => h.service.send(user, input));
    expect(out).toEqual({ pending: true, chat: { id: 'chat-1', title: 'PO' }, turnId: 't1', userMessage: expect.objectContaining({ id: 'm1' }) });
    expect(h.turns.completeDocument).not.toHaveBeenCalled();
    const [[, job, options]] = h.added(PAPER_JOB) as unknown as [[string, { attempt: string; keys: string[] }, { jobId: string; attempts: number }]];
    expect(job).toEqual({ messageId: 'm1', companyId: 'c1', attempt: expect.any(String), keys: [`pages-of-${job.attempt}`] });
    expect(options).toMatchObject({ jobId: `paper-${job.attempt}`, attempts: 2 });
    expect(h.papers.claim).toHaveBeenCalledWith('m1', null, { attempt: job.attempt, keys: job.keys, names: ['bill.jpg'], note: 'make a PO', shopId: 's2', client: 'mobile-app' });
    expect(h.stops.isRunning('t1')).toBe(false);
  });

  it('tells the clean-up of its pages before it stores them, and the clean-up names their message too', async () => {
    const h = build();
    await h.service.send(user, input);
    const [[, clean, options]] = h.added(PAPER_CLEAN_JOB) as unknown as [[string, unknown, { delay: number }]];
    expect(clean).toEqual({ messageId: 'm1', companyId: 'c1', keys: h.pages.keep.mock.calls[0][1] });
    expect(options.delay).toBe(24 * 3_600_000);
    expect(h.queue.add.mock.invocationCallOrder[0]).toBeLessThan(h.pages.keep.mock.invocationCallOrder[0]);
  });

  it('is read in the request when its pages cannot be stored, and the person is told all the same', async () => {
    const h = build();
    h.pages.keep.mockRejectedValue(new Error('quota'));
    expect(await h.service.send(user, input)).toEqual({ pending: false, reply: answer({ userMessage: expect.anything() }) });
    expect(h.added(PAPER_JOB)).toEqual([]);
    expect(h.pages.remove).toHaveBeenCalledWith(h.pages.keep.mock.calls[0][1]);
    expect(h.notices.paperRead).toHaveBeenCalledWith(whom, { read: true, draft: null });
  });

  it('is refused when the queue does not take it, and can be sent again', async () => {
    const h = build();
    h.queue.add.mockImplementation(async (name: string) => {
      if (name === PAPER_JOB) throw new Error('down');
    });
    await expect(h.service.send(user, input)).rejects.toMatchObject({ status: 503, response: { code: 'PAPER_NOT_TAKEN' } });
    expect(h.chats.endUnanswered).toHaveBeenCalledWith({ chatId: 'chat-1', turnId: 't1', text: PAPER_NOT_READ });
    expect(h.pages.remove).toHaveBeenCalledTimes(1);
  });
});

describe('the same paper sent again', () => {
  const inProgress = (askedAt: string, paper?: unknown) => ({ state: 'in_progress', chat, turnId: 't1', userMessage: message(askedAt), ...(paper ? { paper } : {}) });

  it('gets its whole answer once it has one', async () => {
    const h = build();
    h.turns.beginDocument.mockResolvedValue({ state: 'done', chat, turnId: 't1', userMessage: message(), reply: null });
    expect(await h.service.send(user, input)).toMatchObject({ pending: false, reply: { status: 'ok' } });
    expect(h.queue.add).not.toHaveBeenCalled();
    expect(h.notices.paperRead).not.toHaveBeenCalled();
  });

  it('only waits, while the first try is young, has its job, or is being read by a request', async () => {
    const young = build();
    young.turns.beginDocument.mockResolvedValue(inProgress(ago(30_000)));
    const queued = build();
    queued.turns.beginDocument.mockResolvedValue(inProgress(ago(5 * 60_000), kept()));
    for (const state of ['waiting', 'delayed', 'active']) {
      queued.jobs.set('paper-a1', state);
      expect(await queued.service.send(user, input)).toMatchObject({ pending: true, turnId: 't1' });
    }
    const reading = build();
    reading.turns.beginDocument.mockResolvedValue(inProgress(ago(5 * 60_000), kept()));
    reading.stops.begin('t1', { mayStop: false });
    for (const h of [young, reading]) expect(await h.service.send(user, input)).toMatchObject({ pending: true });
    for (const h of [young, queued, reading]) {
      expect(h.papers.claim).not.toHaveBeenCalled();
      expect(h.queue.add).not.toHaveBeenCalled();
    }
  });

  it('is taken up when a server left it behind, by one of two that find it', async () => {
    const h = build();
    h.turns.beginDocument.mockResolvedValue(inProgress(ago(2 * 60_000), kept()));
    h.jobs.set('paper-a1', 'failed');
    expect(await h.service.send(user, input)).toMatchObject({ pending: true });
    expect(h.papers.claim).toHaveBeenCalledWith('m1', 'a1', expect.objectContaining({ keys: [expect.stringMatching(/^pages-of-/)] }));
    expect(h.added(PAPER_JOB)).toHaveLength(1);

    h.papers.claim.mockResolvedValue(false);
    expect(await h.service.send(user, input)).toMatchObject({ pending: true });
    expect(h.added(PAPER_JOB)).toHaveLength(1);
    expect(h.pages.keep).toHaveBeenCalledTimes(1);

    // Stopped before it was given to anybody.
    const bare = build();
    bare.turns.beginDocument.mockResolvedValue(inProgress(ago(2 * 60_000)));
    await bare.service.send(user, input);
    expect(bare.papers.claim).toHaveBeenCalledWith('m1', null, expect.anything());
  });
});

const jobOf = (over: Record<string, unknown> = {}) =>
  ({ name: PAPER_JOB, data: { messageId: 'm1', companyId: 'c1', attempt: 'a1', keys: ['k1'] }, attemptsMade: 0, opts: { attempts: 2 }, updateData: jest.fn().mockResolvedValue(undefined), ...over }) as never;

describe('the job that reads a paper', () => {
  it('reads it as the person is now, in the shop and for the app it was sent from, and tells them', async () => {
    const h = build();
    let client: string | null | undefined;
    h.turns.completeDocument.mockImplementation(async () => {
      client = RequestContextStore.get()?.client;
      return answer({ draft });
    });
    await h.service.read(jobOf());
    const [as, turn, paper, queued] = h.turns.completeDocument.mock.calls[0];
    expect(as).toMatchObject({ id: 'u1', shopId: 's2', homeShopId: 's1' });
    expect(turn).toMatchObject({ turnId: 't1' });
    expect(paper).toEqual({ note: 'make a PO', prompt: 'make a PO', attachments: [photo] });
    expect(queued).toEqual({ lastTry: false, mayWait: true });
    expect(client).toBe('mobile-app');
    expect(h.papers.restartClock).toHaveBeenCalledWith('m1', 'a1');
    expect(h.notices.paperRead).toHaveBeenCalledWith(whom, { read: true, draft });
    expect(h.pages.remove).toHaveBeenCalledWith(['k1']);
  });

  it('works in the home shop when the person may no longer work in the shop the paper came from', async () => {
    const h = build();
    h.papers.find.mockResolvedValue({ turn: { state: 'retry', chat, turnId: 't1', userMessage: message() }, paper: kept({ shopId: 's3', note: '' }), userId: 'u1' });
    await h.service.read(jobOf());
    expect(h.turns.completeDocument.mock.calls[0][0]).toMatchObject({ shopId: 's1' });
    expect(h.turns.completeDocument.mock.calls[0][2]).toMatchObject({ note: '', prompt: expect.stringMatching(/^Read this document/) });
  });

  it('does nothing but clear up when the turn has ended, its chat is gone, or a newer try has it', async () => {
    const h = build();
    h.papers.find.mockResolvedValue(null);
    await h.service.read(jobOf());
    const late = build();
    late.papers.restartClock.mockResolvedValue(false);
    await late.service.read(jobOf());
    for (const { turns, notices, pages } of [h, late]) {
      expect(turns.completeDocument).not.toHaveBeenCalled();
      expect(notices.paperRead).not.toHaveBeenCalled();
      expect(pages.remove).toHaveBeenCalledWith(['k1']);
    }
  });

  it('keeps the pages for the next try after a failure, and the next one is the last', async () => {
    const h = build();
    h.turns.completeDocument.mockRejectedValueOnce(new NotAnsweredYet('unavailable'));
    await expect(h.service.read(jobOf())).rejects.toBeInstanceOf(NotAnsweredYet);
    expect(h.pages.remove).not.toHaveBeenCalled();
    expect(h.notices.paperRead).not.toHaveBeenCalled();
    h.turns.completeDocument.mockResolvedValueOnce(answer({ status: 'failure', reason: 'unavailable', paperRead: undefined }));
    await h.service.read(jobOf({ attemptsMade: 1 }));
    expect(h.turns.completeDocument.mock.calls[1][3]).toEqual({ lastTry: true, mayWait: true });
    expect(h.notices.paperRead).toHaveBeenCalledWith(whom, { read: false, draft: null });
    expect(h.pages.remove).toHaveBeenCalledTimes(1);
  });

  it('waits when another question of the person got in first, also at its last try, and nobody is told that it failed', async () => {
    const h = build();
    h.turns.completeDocument.mockRejectedValue(new NotAnsweredYet('busy'));
    const now = new Date('2027-01-04T06:00:00Z');
    const job = jobOf({ attemptsMade: 1 });
    expect(await h.service.read(job, now)).toEqual(new Date(now.getTime() + 5_000));
    expect(h.turns.completeDocument.mock.calls[0][3]).toEqual({ lastTry: true, mayWait: true });
    expect((job as { updateData: jest.Mock }).updateData).toHaveBeenCalledWith(expect.objectContaining({ attempt: 'a1', waitingSince: now.getTime() }));
    for (const call of [h.pages.remove, h.notices.paperRead, h.chats.endUnanswered]) expect(call).not.toHaveBeenCalled();

    // After eleven minutes it counts as a try that failed.
    const late = jobOf({ data: { messageId: 'm1', companyId: 'c1', attempt: 'a1', keys: ['k1'], waitingSince: now.getTime() - 11 * 60_000 } });
    await expect(h.service.read(late, now)).rejects.toBeInstanceOf(NotAnsweredYet);
    expect(h.turns.completeDocument.mock.calls[1][3]).toEqual({ lastTry: false, mayWait: false });
  });

  it('says that the paper could not be read when its answer says so, and that it was read when only the allowance ended after that', async () => {
    const tooLong = build();
    tooLong.turns.completeDocument.mockResolvedValue(answer({ paperRead: undefined }));
    await tooLong.service.read(jobOf());
    expect(tooLong.notices.paperRead).toHaveBeenCalledWith(whom, { read: false, draft: null });
    const usedUp = build();
    usedUp.turns.completeDocument.mockResolvedValue(answer({ status: 'quota_reached' }));
    await usedUp.service.read(jobOf());
    expect(usedUp.notices.paperRead).toHaveBeenCalledWith(whom, { read: true, draft: null });
  });

  it.each([
    ['has left the company', () => mockPersonIn.mockResolvedValue(null)],
    ['has only a staff login now', () => mockPersonIn.mockResolvedValue({ ...found, role: 'STAFF' })],
    ['was switched off', (h: ReturnType<typeof build>) => h.prisma.user.findUnique.mockResolvedValue({ id: 'u1', isActive: false, deletedAt: null })],
    ['works in a company that was closed', (h: ReturnType<typeof build>) => h.prisma.company.findUnique.mockResolvedValue({ suspendedAt: new Date(), isActive: true })],
    ['works in a company whose plan has ended', (h: ReturnType<typeof build>) => h.subscriptions.writeBlockReason.mockResolvedValue('Your plan has ended.')],
  ])('ends the turn without a reading and without a word when the person %s', async (_why, change) => {
    const h = build();
    change(h);
    await h.service.read(jobOf());
    expect(h.turns.completeDocument).not.toHaveBeenCalled();
    expect(h.chats.endUnanswered).toHaveBeenCalledWith({ chatId: 'chat-1', turnId: 't1', text: PAPER_NOT_READ });
    expect(h.notices.paperRead).not.toHaveBeenCalled();
    expect(h.pages.remove).toHaveBeenCalledWith(['k1']);
  });

  it('tells nobody when the answer was dropped with its chat, and an untold notice does not read the paper again', async () => {
    const dropped = build();
    dropped.turns.completeDocument.mockResolvedValue(answer({ message: null }));
    await dropped.service.read(jobOf());
    expect(dropped.notices.paperRead).not.toHaveBeenCalled();
    const h = build();
    h.notices.paperRead.mockRejectedValue(new Error('down'));
    await expect(h.service.read(jobOf())).resolves.toBeNull();
    expect(h.pages.remove).toHaveBeenCalled();
  });

  it('says which waiting draft its own took the place of', async () => {
    const h = build();
    const replacedDraft = { taskNumber: 420, type: 'reading.po' };
    h.turns.completeDocument.mockResolvedValue(answer({ draft, replacedDraft }));
    await h.service.read(jobOf());
    expect(h.notices.paperRead).toHaveBeenCalledWith(whom, { read: true, draft, replaced: replacedDraft });
  });

  it('reminds of the draft it made two hours later, and not of one that waited before', async () => {
    const h = build();
    h.turns.completeDocument.mockResolvedValue(answer({ draft }));
    await h.service.read(jobOf());
    expect(h.prisma.agentTask.count).toHaveBeenCalledWith({ where: { id: 'task-1', originTurnId: 't1' } });
    expect(h.added(DRAFT_REMINDER_JOB)).toEqual([[DRAFT_REMINDER_JOB, { messageId: 'm1', companyId: 'c1', taskId: 'task-1', userId: 'u1' }, expect.objectContaining({ delay: 2 * 3_600_000, jobId: 'remind-task-1' })]]);

    const older = build();
    older.turns.completeDocument.mockResolvedValue(answer({ draft }));
    older.prisma.agentTask.count.mockResolvedValue(0);
    await older.service.read(jobOf());
    expect(older.notices.paperRead).toHaveBeenCalledWith(whom, { read: true, draft: null });
    expect(older.added(DRAFT_REMINDER_JOB)).toEqual([]);
  });
});

describe('a job that has to wait', () => {
  const now = new Date('2027-01-04T06:00:00Z');

  it('is put off while the person has another question open, and the clock of the paper goes on from there', async () => {
    const h = build();
    h.allowance.turnInProgress.mockResolvedValue(true);
    const job = jobOf();
    expect(await h.service.waitUntil(job, now)).toEqual(new Date(now.getTime() + 5_000));
    expect(h.allowance.turnInProgress).toHaveBeenCalledWith('u1', { exceptTurn: 't1' });
    expect(h.papers.restartClock).toHaveBeenCalledWith('m1', 'a1');
    expect((job as { updateData: jest.Mock }).updateData).toHaveBeenCalledWith(expect.objectContaining({ attempt: 'a1', waitingSince: now.getTime() }));
  });

  it('is put off while an earlier run of it still goes on', async () => {
    const h = build();
    const earlier = h.stops.begin('t1', { mayStop: false });
    expect(await h.service.waitUntil(jobOf(), now)).not.toBeNull();
    earlier.done();
    expect(await h.service.waitUntil(jobOf(), now)).toBeNull();
  });

  it('runs when the person is free, when nothing waits any more, and after eleven minutes in any case', async () => {
    const free = build();
    expect(await free.service.waitUntil(jobOf(), now)).toBeNull();
    const busy = build();
    busy.allowance.turnInProgress.mockResolvedValue(true);
    const since = (minutes: number) => jobOf({ data: { messageId: 'm1', companyId: 'c1', attempt: 'a1', keys: [], waitingSince: now.getTime() - minutes * 60_000 } });
    expect(await busy.service.waitUntil(since(10), now)).not.toBeNull();
    expect(await busy.service.waitUntil(since(11), now)).toBeNull();
    busy.papers.find.mockResolvedValue(null);
    expect(await busy.service.waitUntil(jobOf(), now)).toBeNull();
    expect(await busy.service.waitUntil(jobOf({ name: PAPER_CLEAN_JOB }), now)).toBeNull();
  });

  it('with a reminder waits for seven in the morning, by the clocks of the company', async () => {
    const h = build();
    const reminder = jobOf({ name: DRAFT_REMINDER_JOB });
    // 22:30 in India.
    expect(await h.service.waitUntil(reminder, new Date('2027-01-04T17:00:00Z'))).toEqual(new Date('2027-01-05T01:30:00Z'));
    expect(await h.service.waitUntil(reminder, new Date('2027-01-05T01:30:00Z'))).toBeNull();
    h.prisma.tenantRegionalSettings.findUnique.mockResolvedValue({ timeZone: 'Europe/London' });
    expect(await h.service.waitUntil(reminder, new Date('2027-01-04T17:00:00Z'))).toBeNull();
  });
});

describe('a job that gave up', () => {
  const data = { messageId: 'm1', companyId: 'c1', attempt: 'a1', keys: ['k1'] };

  it('ends the turn so that it can be asked again, and tells the person', async () => {
    const h = build();
    await h.service.giveUp(data);
    expect(h.chats.endUnanswered).toHaveBeenCalledWith({ chatId: 'chat-1', turnId: 't1', text: PAPER_NOT_READ });
    expect(h.notices.paperRead).toHaveBeenCalledWith(whom, { read: false, draft: null });
    expect(h.pages.remove).toHaveBeenCalledWith(['k1']);
  });

  it('says nothing when the turn had ended, or the person has left', async () => {
    const ended = build();
    ended.chats.endUnanswered.mockResolvedValue(false);
    await ended.service.giveUp(data);
    expect(ended.notices.paperRead).not.toHaveBeenCalled();
    const left = build();
    mockPersonIn.mockResolvedValue(null);
    await left.service.giveUp(data);
    expect(left.chats.endUnanswered).toHaveBeenCalled();
    expect(left.notices.paperRead).not.toHaveBeenCalled();
  });
});

describe('the reminder and the clean-up', () => {
  const reminder = { messageId: 'm1', companyId: 'c1', taskId: 'task-1', userId: 'u1' };
  const waiting = { type: 'reading.po', taskNumber: 421, createdAt: new Date(), conversationId: 'chat-1' };

  it('reminds only of a draft of this person that still waits, and only somebody who may still approve it', async () => {
    const h = build();
    await h.service.remind(reminder);
    expect(h.notices.draftWaiting).not.toHaveBeenCalled();
    expect(h.prisma.agentTask.findFirst.mock.calls[0][0].where).toMatchObject({ id: 'task-1', companyId: 'c1', requestedById: 'u1', status: 'WAITING_APPROVAL', conversation: { deletedAt: null }, OR: [{ expiresAt: null }, { expiresAt: { gt: expect.any(Date) } }] });
    h.prisma.agentTask.findFirst.mockResolvedValue(waiting);
    await h.service.remind(reminder);
    expect(h.notices.draftWaiting).toHaveBeenCalledWith(whom, waiting);
    mockPersonIn.mockResolvedValue(null);
    await h.service.remind(reminder);
    expect(h.notices.draftWaiting).toHaveBeenCalledTimes(1);
  });

  it('tries again when a page could not be deleted', async () => {
    const h = build();
    await expect(h.service.clean({ messageId: 'm1', companyId: 'c1', keys: ['k1'] })).resolves.toBeUndefined();
    h.pages.remove.mockResolvedValue(false);
    await expect(h.service.clean({ messageId: 'm1', companyId: 'c1', keys: ['k1'] })).rejects.toThrow('could not be deleted');
  });
});

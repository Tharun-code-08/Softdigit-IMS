import { keptPaper, type KeptPaper } from './kept-paper';
import { KeptPapersService } from './kept-papers.service';

const paper = (attempt: string): KeptPaper => ({ attempt, keys: [`tenant-c1/ai-papers/${attempt}/1.jpg`], names: ['bill.jpg'], note: 'make a PO', shopId: 's1', client: 'mobile-app' });

function harness(over: Record<string, unknown> = {}, chat: Record<string, unknown> = {}) {
  const row: Record<string, unknown> & { payload: Record<string, unknown> | null } = {
    id: 'm1',
    direction: 'IN',
    kind: 'ATTACHMENT',
    body: 'Attached bill.jpg',
    outcome: 'PENDING',
    turnId: 't1',
    createdAt: new Date('2027-01-01T10:00:00Z'),
    feedback: null,
    payload: { page: '/purchase-orders' },
    conversation: { id: 'chat-1', title: 'PO', deletedAt: null, userChannelLinkId: 'link-1', userChannelLink: { userId: 'u1' }, ...chat },
    ...over,
  };
  const prisma: any = {
    $queryRaw: jest.fn().mockResolvedValue([]),
    message: {
      findUnique: jest.fn(async () => row),
      update: jest.fn(async ({ data }: { data: { payload: Record<string, unknown> } }) => {
        row.payload = data.payload;
        return row;
      }),
    },
  };
  prisma.$transaction = jest.fn(async (fn: (tx: unknown) => unknown) => fn(prisma));
  return { row, prisma, papers: new KeptPapersService(prisma) };
}

describe('the try that may read a paper', () => {
  it('is taken by one of two that want it, and the clock starts again', async () => {
    const h = harness();
    expect(await h.papers.claim('m1', null, paper('a1'))).toBe(true);
    expect(await h.papers.claim('m1', null, paper('a2'))).toBe(false);
    expect(h.row.payload).toEqual({ page: '/purchase-orders', paper: paper('a1'), askedAt: expect.any(String) });
    // Left behind: taken over by who knows which try it was.
    expect(await h.papers.claim('m1', 'a1', paper('a2'))).toBe(true);
    expect(keptPaper(h.row.payload)?.attempt).toBe('a2');
  });

  it('is not given once the question has ended, or is gone', async () => {
    expect(await harness({ outcome: 'FAILED' }).papers.claim('m1', null, paper('a1'))).toBe(false);
    const gone = harness();
    gone.prisma.message.findUnique.mockResolvedValue(null);
    expect(await gone.papers.claim('m1', null, paper('a1'))).toBe(false);
    expect(gone.prisma.message.update).not.toHaveBeenCalled();
  });

  it('starts the clock again for itself only', async () => {
    const h = harness({ payload: { paper: paper('a1') } });
    expect(await h.papers.restartClock('m1', 'a2')).toBe(false);
    expect(h.row.payload).not.toHaveProperty('askedAt');
    expect(await h.papers.restartClock('m1', 'a1')).toBe(true);
    expect(h.row.payload).toEqual({ paper: paper('a1'), askedAt: expect.any(String) });
  });
});

describe('a paper that waits', () => {
  const waiting = { payload: { page: '/purchase-orders', paper: paper('a1') } };

  it('is found with its turn, its page and who sent it', async () => {
    expect(await harness(waiting).papers.find('m1', 'a1')).toEqual({
      turn: { state: 'retry', chat: { id: 'chat-1', title: 'PO', linkId: 'link-1', deletedAt: null }, turnId: 't1', userMessage: expect.objectContaining({ id: 'm1', outcome: 'pending' }), page: '/purchase-orders' },
      paper: paper('a1'),
      userId: 'u1',
    });
  });

  it.each([
    ['another try has it', waiting, {}, 'a2'],
    ['it was answered', { ...waiting, outcome: 'COMPLETE' }, {}, 'a1'],
    ['its chat was deleted', waiting, { deletedAt: new Date(), title: null }, 'a1'],
    ['it keeps no paper', { payload: null }, {}, 'a1'],
  ])('is not found when %s', async (_why, over, chat, attempt) => {
    expect(await harness(over, chat).papers.find('m1', attempt)).toBeNull();
  });
});

describe('what a message keeps of a paper', () => {
  it('is read back as it was written, and is nothing when it is not whole', () => {
    expect(keptPaper({ paper: paper('a1') })).toEqual(paper('a1'));
    expect(keptPaper({ paper: { attempt: 'a1', keys: [], names: [] } })).toEqual({ attempt: 'a1', keys: [], names: [], note: '', shopId: null, client: null });
    for (const payload of [null, 'x', {}, { paper: null }, { paper: { attempt: 1, keys: [], names: [] } }, { paper: { attempt: 'a1', keys: [1], names: [] } }, { paper: { attempt: 'a1', keys: [] } }]) expect(keptPaper(payload)).toBeNull();
  });
});

import { Prisma } from '@prisma/client';
import {
  ConversationService,
  claimInboundLease,
  ensureFenced,
  looksLikeTaskModification,
  renewFence,
} from './conversation.service';

const link = {
  id: 'link-1',
  userId: 'u1',
  companyId: 'c1',
  channel: 'WHATSAPP',
  phoneNumber: '919999000111',
  status: 'ACTIVE',
};

const conversation = {
  id: 'conv-1',
  companyId: 'c1',
  userChannelLinkId: 'link-1',
  status: 'ACTIVE',
};

const persistedInbound = { id: 'msg-in-1', conversationId: 'conv-1', direction: 'IN' };

function duplicateKeyError(): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError(
    'Unique constraint failed on the fields: (wa_message_id)',
    { code: 'P2002', clientVersion: 'test' },
  );
}

function buildHarness(options?: { duplicateWaId?: string }) {
  const prisma = {
    userChannelLink: { findUnique: jest.fn().mockResolvedValue(link) },
    conversation: {
      findFirst: jest
        .fn()
        .mockResolvedValueOnce(null) // no ACTIVE conversation yet
        .mockResolvedValueOnce(conversation), // the winner's row after conflict
      create: jest
        .fn()
        .mockRejectedValueOnce(duplicateKeyError()) // loses the insert race
        .mockResolvedValueOnce(conversation),
      update: jest.fn().mockResolvedValue({}),
    },
    // persistInbound runs [message.create, conversation.update] as a batch.
    $transaction: jest.fn((ops: Array<Promise<unknown>>) => Promise.all(ops)),
    message: {
      // An outbound message with the same wa id, or no wa id, is fresh; the
      // duplicate id is rejected by the unique-constraint claim.
      create: jest.fn().mockImplementation(
        ({ data }: { data: Record<string, unknown> }) =>
          options?.duplicateWaId !== undefined && data.waMessageId === options.duplicateWaId
            ? Promise.reject(duplicateKeyError())
            : Promise.resolve(persistedInbound),
      ),
      update: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      // The commit-fence query (status: PROCESSING) passes by default so the
      // standard live pipeline can queue its reply; recovery/answered checks
      // default to null and are overridden per-test.
      findFirst: jest.fn().mockImplementation(async ({ where }: { where: Record<string, unknown> }) => {
        if (where.status === 'PROCESSING') return { id: where.id };
        return null;
      }),
      findMany: jest.fn().mockResolvedValue([]),
    },
  };
  const links = {
    // Rejected last-seen writes must not affect the reply chain (fix #1).
    touchLastSeen: jest.fn().mockRejectedValue(new Error('db hiccup')),
    buildRequestUser: jest.fn().mockResolvedValue({ id: 'u1' }),
    redeemLinkToken: jest.fn(),
  };
  const intents = {
    match: jest.fn().mockReturnValue(null),
    resolveButtonId: jest.fn((t: string) => t),
  };
  const orchestrator = { respond: jest.fn().mockResolvedValue('AI reply') };
  const tasks = { findPending: jest.fn().mockResolvedValue(null) };
  const taskFlow = {
    handleDecision: jest.fn().mockResolvedValue(null),
    pendingReminder: jest.fn(),
  };
  const notifCommands = { detect: jest.fn().mockReturnValue(null) };
  const summarization = { maybeSummarize: jest.fn().mockResolvedValue(undefined) };
  const feedback = { rate: jest.fn().mockResolvedValue({ body: '🙏 Thank you — noted!' }) };
  // A working Redis stand-in so delivery-race buffering behaves like production.
  const redisStore = new Map<string, string>();
  const redis = {
    get: jest.fn(async (k: string) => redisStore.get(k) ?? null),
    set: jest.fn(async (k: string, v: string) => {
      redisStore.set(k, v);
      return 'OK';
    }),
    del: jest.fn(async (k: string) => {
      redisStore.delete(k);
      return 1;
    }),
  };
  const whatsappQueue = { add: jest.fn().mockResolvedValue(undefined) };

  const service = new ConversationService(
    redis as never,
    prisma as never,
    links as never,
    intents as never,
    orchestrator as never,
    tasks as never,
    taskFlow as never,
    notifCommands as never,
    summarization as never,
    feedback as never,
    whatsappQueue as never,
  );

  return {
    prisma,
    links,
    intents,
    orchestrator,
    summarization,
    whatsappQueue,
    feedback,
    redis,
    service,
  };
}

function inboundText(overrides?: Partial<Record<'waMessageId' | 'from' | 'text', string>>) {
  return { waMessageId: 'wamid-in-1', from: '919999000111', text: 'hello', ...overrides };
}

/** handleInboundText awaits the reply chain but fire-and-forgets last-seen. */
async function flush(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve().catch(() => undefined);
  await new Promise((resolve) => setImmediate(resolve));
}

describe('ConversationService inbound reliability (PR-1)', () => {
  describe('fix #1 — last-seen failure must not block the reply', () => {
    it('queues the reply even when touchLastSeen rejects', async () => {
      const h = buildHarness();
      h.links.touchLastSeen.mockRejectedValue(new Error('db hiccup'));
      await h.service.handleInboundText(inboundText());
      await flush();
      expect(h.whatsappQueue.add).toHaveBeenCalled();
      expect(h.summarization.maybeSummarize).toHaveBeenCalledWith('conv-1', 'c1');
    });
  });

  describe('fix #2 — dedupe by unique-constraint claim', () => {
    it('does not reply when the same waMessageId was already claimed', async () => {
      const h = buildHarness({ duplicateWaId: 'wamid-in-1' });
      await h.service.handleInboundText(inboundText());
      await flush();
      expect(h.prisma.message.create).toHaveBeenCalled();
      expect(h.orchestrator.respond).not.toHaveBeenCalled();
      expect(h.whatsappQueue.add).not.toHaveBeenCalled();
    });

    it('processes a fresh message normally', async () => {
      const h = buildHarness();
      await h.service.handleInboundText(inboundText());
      await flush();
      expect(h.orchestrator.respond).toHaveBeenCalled();
      expect(h.whatsappQueue.add).toHaveBeenCalled();
    });
  });

  describe('fix #3 — concurrent first messages share one ACTIVE conversation', () => {
    it('reuses the conflicting conversation row when create loses the race', async () => {
      const h = buildHarness();
      await h.service.handleInboundText(inboundText());
      await flush();
      expect(h.prisma.conversation.create).toHaveBeenCalledWith({
        data: { companyId: 'c1', userChannelLinkId: 'link-1' },
      });
      expect(h.orchestrator.respond).toHaveBeenCalled();
      expect(h.whatsappQueue.add).toHaveBeenCalled();
    });
  });
});

describe('durable inbound lifecycle (PR-8, priority 1)', () => {
  it('claims a processing lease + fence before the reply pipeline and marks PROCESSED after queuing', async () => {
    const h = buildHarness();
    await h.service.handleInboundText(inboundText());
    await flush();

    // Lease CAS sets the fresh fence + lease, before any reply work.
    expect(h.prisma.message.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'msg-in-1' }),
        data: expect.objectContaining({
          status: 'PROCESSING',
          processingFence: expect.any(String),
        }),
      }),
    );
    // The commit re-verified the fence with a single CAS update (fence + an
    // unexpired lease) before queuing — no read-then-act gap (PR9.2).
    expect(h.prisma.message.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'msg-in-1',
          processingFence: expect.any(String),
          processingLeaseAt: expect.anything(),
          status: 'PROCESSING',
        }),
        data: expect.objectContaining({ processingLeaseAt: expect.any(Date) }),
      }),
    );
    // PROCESSED once the reply is queued.
    expect(h.prisma.message.update).toHaveBeenCalledWith({
      where: { id: 'msg-in-1' },
      data: { status: 'PROCESSED', processingLeaseAt: null },
    });
    // Stable job id for the queued reply (PR9.1-2).
    expect(h.whatsappQueue.add).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.objectContaining({ jobId: expect.any(String) }),
    );
  });

  it('recovers a stale PROCESSING turn that died before its reply existed', async () => {
    const h = buildHarness();
    const staleMessage = {
      id: 'msg-stale-1',
      conversationId: 'conv-1',
      waMessageId: 'wamid-stale',
      body: 'stock of pens',
      type: 'text',
      direction: 'IN',
      createdAt: new Date(Date.now() - 30 * 60_000),
      conversation: { id: 'conv-1', companyId: 'c1', userChannelLink: link },
    };
    h.prisma.message.findMany.mockResolvedValueOnce([staleMessage]);
    // No outbound reply exists → recovery re-runs the pipeline.
    h.prisma.message.findFirst.mockResolvedValueOnce(null);

    await h.service.recoverStaleInbound();

    expect(h.prisma.message.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: 'msg-stale-1' }),
      }),
    );
    expect(h.orchestrator.respond).toHaveBeenCalled();
    expect(h.whatsappQueue.add).toHaveBeenCalled();
  });

  it('reconciles a crashed turn whose reply was queued: re-enqueues a lost job exactly once', async () => {
    const h = buildHarness();
    const staleMessage = {
      id: 'msg-stale-2',
      conversationId: 'conv-1',
      waMessageId: null,
      body: 'stock of pens',
      type: 'text',
      direction: 'IN',
      createdAt: new Date(Date.now() - 30 * 60_000),
      conversation: { id: 'conv-1', companyId: 'c1', userChannelLink: link },
    };
    h.prisma.message.findMany.mockResolvedValueOnce([staleMessage]);
    // The reply was QUEUED before the crash (its send job may have been lost).
    h.prisma.message.findFirst.mockResolvedValueOnce({ id: 'out-1', type: 'text', status: 'QUEUED' });

    await h.service.recoverStaleInbound();

    expect(h.orchestrator.respond).not.toHaveBeenCalled();
    // Stable job id: the lost send is rebuilt exactly once.
    expect(h.whatsappQueue.add).toHaveBeenCalledWith(
      'send-text',
      { messageId: 'out-1' },
      { jobId: 'out-1' },
    );
    expect(h.prisma.message.update).toHaveBeenCalledWith({
      where: { id: 'msg-stale-2' },
      data: { status: 'PROCESSED', processingLeaseAt: null },
    });
  });

  it('does NOT re-enqueue an already-SENT answer', async () => {
    const h = buildHarness();
    const staleMessage = {
      id: 'msg-stale-4',
      conversationId: 'conv-1',
      waMessageId: null,
      body: 'stock of pens',
      type: 'text',
      direction: 'IN',
      createdAt: new Date(Date.now() - 30 * 60_000),
      conversation: { id: 'conv-1', companyId: 'c1', userChannelLink: link },
    };
    h.prisma.message.findMany.mockResolvedValueOnce([staleMessage]);
    h.prisma.message.findFirst.mockResolvedValueOnce({ id: 'out-1', type: 'text', status: 'SENT' });

    await h.service.recoverStaleInbound();

    expect(h.orchestrator.respond).not.toHaveBeenCalled();
    expect(h.whatsappQueue.add).not.toHaveBeenCalled();
    expect(h.prisma.message.update).toHaveBeenCalledWith({
      where: { id: 'msg-stale-4' },
      data: { status: 'PROCESSED', processingLeaseAt: null },
    });
  });

  it('reconciles an abandoned SENDING outbound send to DELIVERY_UNKNOWN (PR9.1-2)', async () => {
    const h = buildHarness();
    await h.service.reconcileAbandonedSending();

    expect(h.prisma.message.updateMany).toHaveBeenCalledWith({
      where: {
        status: 'SENDING',
        processingLeaseAt: { lt: expect.any(Date) },
      },
      data: {
        status: 'DELIVERY_UNKNOWN',
        error: expect.stringContaining('Abandoned SENDING'),
      },
    });
  });

  describe('delivery webhook race + statuses (PR9.2)', () => {
    function statusHarness(unknownCallbackRow = false) {
      const h = buildHarness();
      h.prisma.message.updateMany = jest.fn().mockResolvedValue({ count: unknownCallbackRow ? 0 : 1 });
      return { ...h };
    }

    it('advances SENT → DELIVERED by provider id, and resolves an UNKNOWN row on Meta failure', async () => {
      const h = statusHarness();
      await h.service.handleDeliveryStatuses([
        { id: 'wamid-1', status: 'delivered' },
        { id: 'wamid-2', status: 'failed' },
      ]);
      expect(h.prisma.message.updateMany).toHaveBeenCalledWith({
        where: { waMessageId: 'wamid-1', status: { in: ['SENT', 'DELIVERY_UNKNOWN'] } },
        data: { status: 'DELIVERED' },
      });
      expect(h.prisma.message.updateMany).toHaveBeenCalledWith({
        where: { waMessageId: 'wamid-2', status: { in: ['SENDING', 'QUEUED', 'SENT', 'DELIVERY_UNKNOWN'] } },
        data: { status: 'FAILED', error: 'Meta delivery callback: failed' },
      });
    });

    it('accepts a Meta "sent" callback for a row still SENDING (acceptance evidence)', async () => {
      const h = statusHarness();
      await h.service.handleDeliveryStatuses([{ id: 'wamid-3', status: 'sent' }]);
      expect(h.prisma.message.updateMany).toHaveBeenCalledWith({
        where: { waMessageId: 'wamid-3', status: { in: ['SENDING'] } },
        data: { status: 'SENT', error: 'Meta delivery callback: sent' },
      });
    });

    it('BUFFERS a callback whose wamid is unknown yet (webhook beats provider-id persist)', async () => {
      const h = statusHarness(true); // no row matched yet
      await h.service.handleDeliveryStatuses([{ id: 'wamid-race', status: 'delivered' }]);

      // Buffered, not lost:
      expect(await h.service.takePendingDelivery('wamid-race')).toBe('delivered');
      // The buffer is consumed on read (applied exactly once).
      expect(await h.service.takePendingDelivery('wamid-race')).toBeNull();
    });

    it('applies the buffered callback when the send worker persists the provider id', async () => {
      const h = statusHarness(true);
      // Callback arrives FIRST (unknown wamid) → buffered.
      await h.service.handleDeliveryStatuses([{ id: 'wamid-race2', status: 'delivered' }]);

      // Send worker then persists SENT + the id → the buffered callback applies.
      h.prisma.message.updateMany = jest.fn().mockResolvedValue({ count: 1 });
      await h.service.applyBufferedDeliveryOnSend('out-race', 'wamid-race2');

      expect(h.prisma.message.updateMany).toHaveBeenCalledWith({
        where: { id: 'out-race', status: { in: ['SENT'] } },
        data: { status: 'DELIVERED' },
      });
    });
  });

  it('a lost lease race skips the message (cluster-safe single recovery)', async () => {
    const h = buildHarness();
    const staleMessage = {
      id: 'msg-stale-3',
      conversationId: 'conv-1',
      waMessageId: null,
      body: 'stock of pens',
      type: 'text',
      direction: 'IN',
      createdAt: new Date(Date.now() - 30 * 60_000),
      conversation: { id: 'conv-1', companyId: 'c1', userChannelLink: link },
    };
    h.prisma.message.findMany.mockResolvedValueOnce([staleMessage]);
    // Another instance holds the fresh lease → CAS returns count 0.
    h.prisma.message.updateMany.mockResolvedValueOnce({ count: 0 });

    await h.service.recoverStaleInbound();

    expect(h.orchestrator.respond).not.toHaveBeenCalled();
  });
});

/**
 * Fence semantics (PR9.1-1) against a row store that reproduces the exact
 * Postgres conditions: claim = CAS while the lease is expired/absent;
 * renewal + commit = CAS on (fence == own AND lease unexpired).
 */
describe('lease expiry and worker overlap — fencing (PR9.1-1)', () => {
  function fenceRowHarness() {
    const h = buildHarness();
    const row = {
      id: 'msg-fence-1',
      processingFence: null as string | null,
      leaseUntil: null as number | null,
    };
    const leaseValid = () => row.leaseUntil !== null && row.leaseUntil > Date.now();

    // updateMany honours all the real WHERE conditions the service uses.
    h.prisma.message.updateMany.mockImplementation(
      async ({
        where,
        data,
      }: {
        where: { id?: string; processingFence?: string; processingLeaseAt?: unknown; OR?: unknown };
        data: Record<string, unknown>;
      }) => {
        const expired = !leaseValid();
        const isClaim = 'OR' in (where as Record<string, unknown>);
        if (where.id !== 'msg-fence-1') return { count: 0 };

        if (isClaim) {
          // Claim: only when the lease is expired or absent.
          if (!expired) return { count: 0 };
          row.processingFence = data.processingFence as string;
          row.leaseUntil = (data.processingLeaseAt as Date).getTime();
          return { count: 1 };
        }
        // Renewal/commit: fence must be OURS and the lease UNEXPIRED.
        if (expired || row.processingFence !== where.processingFence) return { count: 0 };
        row.leaseUntil = (data.processingLeaseAt as Date).getTime();
        return { count: 1 };
      },
    );
    // findFirst honours the commit-fence conditions.
    h.prisma.message.findFirst.mockImplementation(
      async ({
        where,
      }: {
        where: { id?: string; processingFence?: string; processingLeaseAt?: unknown; status?: string };
      }) => {
        if (where.id !== 'msg-fence-1') return null;
        if (!leaseValid() || row.processingFence !== where.processingFence) return null;
        if (where.status === 'PROCESSING' && !row.processingFence) return null;
        return { id: 'msg-fence-1' };
      },
    );
    return { h, row };
  }

  it('claim mints a fresh fence and a future lease', async () => {
    const { h } = fenceRowHarness();
    const fence = await claimInboundLease(h.prisma as never, 'msg-fence-1');
    expect(fence).toEqual(expect.any(String));
    expect(await claimInboundLease(h.prisma as never, 'msg-fence-1')).toBeNull(); // still leased
  });

  it('EXPIRATION WITHOUT TAKEOVER: an expired worker can neither renew nor commit', async () => {
    const { h, row } = fenceRowHarness();
    const fence = (await claimInboundLease(h.prisma as never, 'msg-fence-1')) as string;

    // The worker is paused past its lease — nobody else claims. The lease
    // clock simply passes (no takeover happened).
    row.leaseUntil = Date.now() - 1_000;

    // The expired worker's heartbeat and commit must BOTH fail.
    expect(await renewFence(h.prisma as never, 'msg-fence-1', fence)).toBe(false);
    expect(await ensureFenced(h.prisma as never, 'msg-fence-1', fence)).toBe(false);
  });

  it('EXPIRATION WITH TAKEOVER: the sweeper claims a new fence; the old worker fails everything', async () => {
    const { h, row } = fenceRowHarness();
    const fenceA = (await claimInboundLease(h.prisma as never, 'msg-fence-1')) as string;
    row.leaseUntil = Date.now() - 1_000; // lease expires

    // Sweeper takes over: claim succeeds with a NEW fence.
    const fenceB = (await claimInboundLease(h.prisma as never, 'msg-fence-1')) as string;
    expect(fenceB).not.toBe(fenceA);

    // Old worker (possibly resuming after a pause): everything rejected.
    expect(await renewFence(h.prisma as never, 'msg-fence-1', fenceA)).toBe(false);
    expect(await ensureFenced(h.prisma as never, 'msg-fence-1', fenceA)).toBe(false);
    // New worker proceeds normally.
    expect(await renewFence(h.prisma as never, 'msg-fence-1', fenceB)).toBe(true);
    expect(await ensureFenced(h.prisma as never, 'msg-fence-1', fenceB)).toBe(true);
  });

  it('DELAYED HEARTBEAT: a renewal that lands after a takeover is rejected (CAS)', async () => {
    const { h, row } = fenceRowHarness();
    const fenceA = (await claimInboundLease(h.prisma as never, 'msg-fence-1')) as string;
    row.leaseUntil = Date.now() - 1_000;
    const fenceB = (await claimInboundLease(h.prisma as never, 'msg-fence-1')) as string;

    // Worker A's delayed heartbeat arrives after B took over.
    const renewed = await renewFence(h.prisma as never, 'msg-fence-1', fenceA);
    expect(renewed).toBe(false);
    expect(row.processingFence).toBe(fenceB);

    // And B's own heartbeat still works.
    expect(await renewFence(h.prisma as never, 'msg-fence-1', fenceB)).toBe(true);
  });
});

describe('feedback loop (PR-4)', () => {
  it('routes a 👍 reply to the feedback service instead of the AI', async () => {
    const h = buildHarness();
    await h.service.handleInboundText(inboundText({ waMessageId: 'wamid-fb-1', text: '👍' }));
    await flush();
    expect(h.feedback.rate).toHaveBeenCalledWith('conv-1', '👍');
    expect(h.orchestrator.respond).not.toHaveBeenCalled();
    expect(h.intents.match).not.toHaveBeenCalled();
    expect(h.whatsappQueue.add).toHaveBeenCalled();
  });

  it('keeps plain gratitude at the intent tier ("ok" is not a rating)', async () => {
    const h = buildHarness();
    await h.service.handleInboundText(inboundText({ waMessageId: 'wamid-fb-2', text: 'ok' }));
    await flush();
    expect(h.feedback.rate).not.toHaveBeenCalled();
    expect(h.intents.match).toHaveBeenCalled();
  });
});

describe('looksLikeTaskModification (#18)', () => {
  it.each([
    'change the quantity to 25',
    'update it to supplier X',
    'wrong supplier, use other one',
    'qty 40 instead',
    'make it 10 boxes',
    'reduce the total',
  ])('routes a clear draft modification: %s', (text) => {
    expect(looksLikeTaskModification(text)).toBe(true);
  });

  it.each([
    'hi',
    'thanks',
    'what is my stock level for rice',
    'can you tell me about the product dates',
    'show my invoices with overdue items',
  ])('keeps an unrelated question out of the edit path: %s', (text) => {
    expect(looksLikeTaskModification(text)).toBe(false);
  });

  it('still routes draft-specific nouns that only make sense against the pending draft', () => {
    expect(looksLikeTaskModification('supplier X for that one')).toBe(true);
    expect(looksLikeTaskModification('customer should be Acme')).toBe(true);
  });
});

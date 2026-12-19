import { FLOW_SESSION_TTL_MS, FlowSessionService } from './flow-session.service';

const link = { id: 'link1', companyId: 'c1', userId: 'u1', phoneNumber: '919800000001' } as never;
const now = new Date('2026-12-16T10:00:00Z');

function session(over: Record<string, unknown> = {}) {
  return { id: 's1', companyId: 'c1', userId: 'u1', userChannelLinkId: 'link1', conversationId: 'conv1', flowKey: 'add_product', tokenHash: 'h', status: 'OPEN', context: null, expiresAt: new Date(now.getTime() + 60_000), submittedAt: null, createdAt: now, userChannelLink: { phoneNumber: '919800000001' }, ...over };
}

function build(found: unknown, taken = 1) {
  const prisma = {
    whatsAppFlowSession: {
      findUnique: jest.fn().mockResolvedValue(found),
      updateMany: jest.fn().mockResolvedValue({ count: taken }),
      create: jest.fn().mockResolvedValue({ id: 'new-id' }),
      deleteMany: jest.fn().mockResolvedValue({ count: 2 }),
    },
    $transaction: jest.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
  };
  return { service: new FlowSessionService(prisma as never), prisma };
}

describe('FlowSessionService.open', () => {
  it('makes a random token, keeps only its hash, and cancels the person’s earlier open form of that kind', async () => {
    const { service, prisma } = build(null);
    const out = await service.open({ link, conversationId: 'conv1', flowKey: 'add_product', context: { warehouses: ['w1'] }, now });
    expect(out.token).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(out.sessionId).toBe('new-id');
    expect(out.expiresAt).toEqual(new Date(now.getTime() + FLOW_SESSION_TTL_MS));

    const create = prisma.whatsAppFlowSession.create.mock.calls[0][0].data;
    expect(create).toMatchObject({ companyId: 'c1', userId: 'u1', userChannelLinkId: 'link1', conversationId: 'conv1', flowKey: 'add_product', context: { warehouses: ['w1'] } });
    expect(create.tokenHash).toBe(FlowSessionService.hashToken(out.token));
    expect(JSON.stringify(create)).not.toContain(out.token);

    expect(prisma.whatsAppFlowSession.updateMany).toHaveBeenCalledWith({ where: { userChannelLinkId: 'link1', flowKey: 'add_product', status: 'OPEN' }, data: { status: 'CANCELLED' } });
    // Both happen together: never a moment with two open forms, or with none after a failure.
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it('two forms never get the same token', async () => {
    const { service } = build(null);
    const a = await service.open({ link, conversationId: 'c', flowKey: 'add_product', now });
    const b = await service.open({ link, conversationId: 'c', flowKey: 'add_product', now });
    expect(a.token).not.toBe(b.token);
  });
});

describe('FlowSessionService.consume', () => {
  const from = '919800000001';

  it('takes the answer once, from the number the form was sent to, and marks it answered in the same step', async () => {
    const { service, prisma } = build(session());
    const out = await service.consume('the-token', from, now);
    expect(out).toMatchObject({ ok: true, session: { id: 's1', status: 'SUBMITTED', submittedAt: now, companyId: 'c1', userId: 'u1' } });
    expect(prisma.whatsAppFlowSession.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { tokenHash: FlowSessionService.hashToken('the-token') } }));
    // The update itself checks the form is still open and unexpired, so a repeat cannot also succeed.
    expect(prisma.whatsAppFlowSession.updateMany).toHaveBeenCalledWith({ where: { id: 's1', status: 'OPEN', expiresAt: { gt: now } }, data: { status: 'SUBMITTED', submittedAt: now } });
  });

  it('does not return the number it checked against', async () => {
    const { service } = build(session());
    const out = await service.consume('t', from, now);
    expect(out.ok && 'userChannelLink' in out.session).toBe(false);
  });

  it('a token it does not know, or that is not a token', async () => {
    const { service, prisma } = build(null);
    await expect(service.consume('nope', from, now)).resolves.toEqual({ ok: false, reason: 'unknown' });
    for (const bad of [undefined, null, 42, '', 'x'.repeat(201), { a: 1 }]) await expect(service.consume(bad, from, now)).resolves.toEqual({ ok: false, reason: 'unknown' });
    expect(prisma.whatsAppFlowSession.findUnique).toHaveBeenCalledTimes(1);
  });

  it('an answer from another number is refused and does not use the form up', async () => {
    const { service, prisma } = build(session());
    await expect(service.consume('t', '919999999999', now)).resolves.toEqual({ ok: false, reason: 'other_number' });
    expect(prisma.whatsAppFlowSession.updateMany).not.toHaveBeenCalled();
  });

  it.each([
    ['SUBMITTED', 'used'],
    ['CANCELLED', 'cancelled'],
    ['EXPIRED', 'expired'],
  ] as const)('a %s form is %s', async (status, reason) => {
    const { service, prisma } = build(session({ status }));
    await expect(service.consume('t', from, now)).resolves.toEqual({ ok: false, reason });
    expect(prisma.whatsAppFlowSession.updateMany).not.toHaveBeenCalled();
  });

  it('an open form past its time is expired', async () => {
    const { service } = build(session({ expiresAt: new Date(now.getTime() - 1) }));
    await expect(service.consume('t', from, now)).resolves.toEqual({ ok: false, reason: 'expired' });
    const exactly = build(session({ expiresAt: now }));
    await expect(exactly.service.consume('t', from, now)).resolves.toEqual({ ok: false, reason: 'expired' });
  });

  it('when another delivery of the same answer wins the race, this one is told the form was used', async () => {
    const { service } = build(session(), 0);
    await expect(service.consume('t', from, now)).resolves.toEqual({ ok: false, reason: 'used' });
  });

  it('two deliveries at once: only the one the database lets through succeeds', async () => {
    const { service, prisma } = build(session());
    prisma.whatsAppFlowSession.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    const [a, b] = await Promise.all([service.consume('t', from, now), service.consume('t', from, now)]);
    expect([a.ok, b.ok].sort()).toEqual([false, true]);
  });
});

describe('FlowSessionService sweeps', () => {
  it('expires open forms past their time', async () => {
    const { service, prisma } = build(null, 3);
    await expect(service.expireStale(now)).resolves.toBe(3);
    expect(prisma.whatsAppFlowSession.updateMany).toHaveBeenCalledWith({ where: { status: 'OPEN', expiresAt: { lte: now } }, data: { status: 'EXPIRED' } });
  });

  it('deletes only forms that are no longer open and are a week old', async () => {
    const { service, prisma } = build(null);
    await expect(service.purgeOld(now)).resolves.toBe(2);
    expect(prisma.whatsAppFlowSession.deleteMany).toHaveBeenCalledWith({ where: { status: { not: 'OPEN' }, createdAt: { lt: new Date(now.getTime() - 7 * 24 * 3600_000) } } });
  });
});

describe('FlowSessionService.peek and saveContext', () => {
  it('finds an open form by its token without using it up, and does not need the phone number', async () => {
    const { service, prisma } = build(session());
    const out = await service.peek('tok', now);
    expect(out).toMatchObject({ ok: true, session: { id: 's1' } });
    expect(prisma.whatsAppFlowSession.updateMany).not.toHaveBeenCalled();
    expect(prisma.whatsAppFlowSession.findUnique).toHaveBeenCalledWith({ where: { tokenHash: FlowSessionService.hashToken('tok') } });
  });

  it('says why a form cannot be served: not ours, answered, replaced, or too old', async () => {
    expect(await build(null).service.peek('tok', now)).toEqual({ ok: false, reason: 'unknown' });
    expect(await build(session()).service.peek(42, now)).toEqual({ ok: false, reason: 'unknown' });
    expect(await build(session()).service.peek('x'.repeat(500), now)).toEqual({ ok: false, reason: 'unknown' });
    expect(await build(session({ status: 'SUBMITTED' })).service.peek('tok', now)).toEqual({ ok: false, reason: 'used' });
    expect(await build(session({ status: 'CANCELLED' })).service.peek('tok', now)).toEqual({ ok: false, reason: 'cancelled' });
    expect(await build(session({ status: 'EXPIRED' })).service.peek('tok', now)).toEqual({ ok: false, reason: 'expired' });
    expect(await build(session({ expiresAt: new Date(now.getTime() - 1) })).service.peek('tok', now)).toEqual({ ok: false, reason: 'expired' });
  });

  it('keeps the form’s progress only while it is open and unexpired', async () => {
    const open = build(session(), 1);
    expect(await open.service.saveContext('s1', { step: 'ITEMS' }, now)).toBe(true);
    expect(open.prisma.whatsAppFlowSession.updateMany).toHaveBeenCalledWith({ where: { id: 's1', status: 'OPEN', expiresAt: { gt: now } }, data: { context: { step: 'ITEMS' } } });
    expect(await build(session(), 0).service.saveContext('s1', { step: 'ITEMS' }, now)).toBe(false);
  });
});

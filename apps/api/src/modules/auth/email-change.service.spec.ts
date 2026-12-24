import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { EmailChangeService, maskAddress } from './email-change.service';

/** Just enough of ioredis for the service. */
function fakeRedis() {
  const store = new Map<string, string>();
  return {
    store,
    get: jest.fn(async (k: string) => store.get(k) ?? null),
    set: jest.fn(async (k: string, v: string) => {
      store.set(k, v);
      return 'OK';
    }),
    del: jest.fn(async (k: string) => (store.delete(k) ? 1 : 0)),
    incr: jest.fn(async (k: string) => {
      const n = Number(store.get(k) ?? 0) + 1;
      store.set(k, String(n));
      return n;
    }),
    expire: jest.fn(async () => 1),
    multi: jest.fn(() => {
      const ops: Array<() => unknown> = [];
      const chain = {
        get: (k: string) => (ops.push(() => store.get(k) ?? null), chain),
        del: (k: string) => (ops.push(() => (store.delete(k) ? 1 : 0)), chain),
        exec: async () => ops.map((op) => [null, op()]),
      };
      return chain;
    }),
  };
}

function setup(opts: { taken?: string[]; updateCount?: number; uniqueViolation?: boolean } = {}) {
  const sent: Array<{ to: string; subject: string; text: string; sensitive?: boolean }> = [];
  const users: Record<string, { id: string; email: string; name: string; isActive: boolean }> = {
    u1: { id: 'u1', email: 'priya@example.com', name: 'Priya', isActive: true },
  };
  const tx = {
    user: {
      updateMany: jest.fn(async () => {
        if (opts.uniqueViolation) throw new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' });
        return { count: opts.updateCount ?? 1 };
      }),
    },
    passwordResetRequest: { updateMany: jest.fn(async () => ({ count: 0 })) },
  };
  const prisma = {
    user: {
      findUnique: jest.fn(async ({ where }: { where: { id?: string; email?: string } }) => {
        if (where.id) return users[where.id] ?? null;
        return opts.taken?.includes(where.email ?? '') ? { id: 'someone' } : null;
      }),
    },
    $transaction: jest.fn(async (work: (t: typeof tx) => unknown) => work(tx)),
  };
  const mail = {
    isConfigured: () => true,
    sendPlatformMail: jest.fn(async (m: { to: string; subject: string; text: string; sensitive?: boolean }) => {
      sent.push(m);
    }),
  };
  const config = { get: jest.fn((key: string) => (key === 'PLATFORM_ADMIN_EMAILS' ? 'root@platform.test' : 'https://app.softdigitconsulting.com')) };
  const audit = { log: jest.fn(async () => undefined) };
  const redis = fakeRedis();
  const alerts = { notify: jest.fn(async () => undefined) };
  const svc = new EmailChangeService(prisma as never, mail as never, config as never, audit as never, redis as never, alerts as never);
  const codeFrom = (i: number) => /\b(\d{6})\b/.exec(sent[i].text)![1];
  const tokenFrom = (i: number) => decodeURIComponent(/token=([^\s)"&]+)/.exec(sent[i].text)![1]);
  return { svc, sent, tx, alerts, audit, redis, codeFrom, tokenFrom };
}

describe('EmailChangeService', () => {
  it('moves the account in three steps: code to the old address, link to the new one, confirm', async () => {
    const t = setup();
    const started = await t.svc.start('u1', ' New.Address@Example.com ');
    expect(started.codeSentTo).toBe('pr•••@example.com');
    expect(t.sent[0]).toMatchObject({ to: 'priya@example.com', sensitive: true });

    const verified = await t.svc.verifyCurrent('u1', started.ticket, t.codeFrom(0));
    expect(verified.linkSentTo).toBe('new.address@example.com');
    expect(t.sent[1]).toMatchObject({ to: 'new.address@example.com', sensitive: true });

    const done = await t.svc.confirm(t.tokenFrom(1), { ip: '1.2.3.4' });
    expect(done.email).toBe('new.address@example.com');
    expect(t.tx.user.updateMany).toHaveBeenCalledWith({
      where: { id: 'u1', email: 'priya@example.com', isActive: true, OR: [{ passwordChangedAt: null }, { passwordChangedAt: { lte: expect.any(Date) } }] },
      data: { email: 'new.address@example.com' },
    });
    expect(t.tx.passwordResetRequest.updateMany).toHaveBeenCalled();
    expect(t.alerts.notify).toHaveBeenCalledWith('u1', 'email_changed', expect.anything(), expect.objectContaining({ to: 'priya@example.com' }));
    expect(t.alerts.notify).toHaveBeenCalledWith('u1', 'email_changed', expect.anything(), expect.objectContaining({ to: 'new.address@example.com' }));
    expect(t.audit.log).toHaveBeenCalled();
  });

  it('a link works once', async () => {
    const t = setup();
    const { ticket } = await t.svc.start('u1', 'new@example.com');
    await t.svc.verifyCurrent('u1', ticket, t.codeFrom(0));
    const token = t.tokenFrom(1);
    await t.svc.confirm(token);
    await expect(t.svc.confirm(token)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses the same address, a taken address and a reserved address', async () => {
    const t = setup({ taken: ['taken@example.com'] });
    await expect(t.svc.start('u1', 'PRIYA@example.com')).rejects.toBeInstanceOf(BadRequestException);
    await expect(t.svc.start('u1', 'taken@example.com')).rejects.toBeInstanceOf(ConflictException);
    await expect(t.svc.start('u1', 'root@platform.test')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(t.svc.start('u1', 'not-an-email')).rejects.toBeInstanceOf(BadRequestException);
    expect(t.sent).toHaveLength(0);
  });

  it('allows five wrong codes, then makes you start again', async () => {
    const t = setup();
    const { ticket } = await t.svc.start('u1', 'new@example.com');
    const wrong = t.codeFrom(0) === '111111' ? '222222' : '111111';
    for (let i = 0; i < 4; i++) await expect(t.svc.verifyCurrent('u1', ticket, wrong)).rejects.toThrow(/tr(y|ies) left/);
    await expect(t.svc.verifyCurrent('u1', ticket, wrong)).rejects.toThrow('Start again');
    await expect(t.svc.verifyCurrent('u1', ticket, t.codeFrom(0))).rejects.toThrow('expired');
  });

  it("refuses another person's code ticket", async () => {
    const t = setup();
    const { ticket } = await t.svc.start('u1', 'new@example.com');
    await expect(t.svc.verifyCurrent('u2', ticket, t.codeFrom(0))).rejects.toBeInstanceOf(BadRequestException);
  });

  it('does not move the account when it changed meanwhile or the address was taken', async () => {
    const stale = setup({ updateCount: 0 });
    const a = await stale.svc.start('u1', 'new@example.com');
    await stale.svc.verifyCurrent('u1', a.ticket, stale.codeFrom(0));
    await expect(stale.svc.confirm(stale.tokenFrom(1))).rejects.toThrow('no longer applies');
    expect(stale.alerts.notify).not.toHaveBeenCalled();

    const raced = setup({ uniqueViolation: true });
    const b = await raced.svc.start('u1', 'new@example.com');
    await raced.svc.verifyCurrent('u1', b.ticket, raced.codeFrom(0));
    await expect(raced.svc.confirm(raced.tokenFrom(1))).rejects.toBeInstanceOf(ConflictException);
  });

  it('limits how often someone can start', async () => {
    const t = setup();
    for (let i = 0; i < 5; i++) await t.svc.start('u1', `new${i}@example.com`);
    await expect(t.svc.start('u1', 'new9@example.com')).rejects.toThrow('Too many attempts');
  });
});

describe('maskAddress', () => {
  it('keeps the domain and the first letters', () => {
    expect(maskAddress('priya@example.com')).toBe('pr•••@example.com');
    expect(maskAddress('a@b.co')).toBe('a•••@b.co');
  });
});

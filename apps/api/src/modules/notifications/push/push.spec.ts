import { AlertType, NotificationModule, NotificationStatus, RoleName } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { ExpoPushClient, isExpoPushToken, type ExpoMessage } from './expo-push.client';
import { hiddenInPhoneApp, isCrmNotice, pushAllowed, pushTextFor, waitsForMorning } from './push-text';
import { LOW_STOCK_PUSH_EVERY_S, PushProcessor, PushService, RECEIPT_DELAY_MS, pushEnabled } from './push.service';

const TOKEN_A = 'ExponentPushToken[aaaaaaaaaaaaaaaaaaaa]';
const TOKEN_B = 'ExponentPushToken[bbbbbbbbbbbbbbbbbbbb]';
const message = (to: string): ExpoMessage => ({ to, title: 't', body: 'b', data: {}, sound: 'default', priority: 'high' });

describe('push text (mobile A12)', () => {
  it('never uses the notification’s own words: a fixed phrase per kind', () => {
    expect(pushTextFor({ module: NotificationModule.PURCHASE_ORDER, type: AlertType.PURCHASE_ORDER_CREATED })).toEqual({ title: 'New purchase order', body: 'Open SoftdigitIMS to see it.' });
    expect(pushTextFor({ module: NotificationModule.INVENTORY, type: AlertType.LOW_STOCK }).title).toBe('Stock is running low');
    // Support replies (release 9 follow-up): the lock screen shows that support replied, never the reply.
    expect(pushTextFor({ module: NotificationModule.SYSTEM, type: AlertType.SUPPORT_REPLY })).toEqual({ title: 'SoftDigit support replied', body: 'Open SoftdigitIMS to see it.' });
    // One sentence for a paper that was read and for one that was not.
    expect(pushTextFor({ module: NotificationModule.SYSTEM, type: AlertType.ASSISTANT_PAPER_READ })).toEqual({ title: 'Ask AI is done with your paper', body: 'Open SoftdigitIMS to see it.' });
    expect(pushTextFor({ module: NotificationModule.SYSTEM, type: AlertType.ASSISTANT_DRAFT_WAITING }).title).toBe('A draft is waiting for your yes');
  });

  it('reads approval notifications as approvals, not purchase orders', () => {
    expect(pushTextFor({ module: NotificationModule.APPROVAL, type: AlertType.PURCHASE_ORDER_CREATED }).title).toBe('An approval is waiting for you');
    expect(pushTextFor({ module: NotificationModule.APPROVAL, type: AlertType.PURCHASE_ORDER_APPROVED }).title).toBe('Your request was approved');
    expect(pushTextFor({ module: NotificationModule.APPROVAL, type: AlertType.PURCHASE_ORDER_REJECTED }).title).toBe('Your request was rejected');
    expect(pushTextFor({ module: NotificationModule.APPROVAL, type: AlertType.HR_PAY_CHANGED }).title).toBe('A change of pay waits for your yes');
    expect(pushTextFor({ module: NotificationModule.APPROVAL, type: AlertType.HR_BANK_CHANGED }).title).toBe('A bank account waits for your yes');
    expect(pushTextFor({ module: NotificationModule.SYSTEM, type: AlertType.HR_PAY_CHANGED }).title).toBe('Pay of staff was changed');
  });

  it('every alert type has its own phrase', () => {
    for (const type of Object.values(AlertType)) {
      expect(pushTextFor({ module: NotificationModule.SYSTEM, type }).title).not.toBe('New notification');
    }
  });
});

describe('push settings (mobile A12)', () => {
  const on = { pushEnabled: true, grCreated: true, grApproved: true, grRejected: true, poApprovalRequired: true, poApproved: true, poRejected: true, lowStockAlert: true, transferCompleted: true, inventoryAdjustment: true, loginAlert: true, deviceAlert: true, assistantNotices: true };
  const lowStock = { module: NotificationModule.INVENTORY, type: AlertType.LOW_STOCK };
  const approval = { module: NotificationModule.APPROVAL, type: AlertType.PURCHASE_ORDER_CREATED };

  it('no saved settings = defaults (on)', () => expect(pushAllowed(null, lowStock)).toBe(true));
  it('"push" off stops everything, approvals too', () => {
    expect(pushAllowed({ ...on, pushEnabled: false }, lowStock)).toBe(false);
    expect(pushAllowed({ ...on, pushEnabled: false }, approval)).toBe(false);
  });
  it('a kind’s own switch', () => expect(pushAllowed({ ...on, lowStockAlert: false }, lowStock)).toBe(false));
  it.each([AlertType.ASSISTANT_PAPER_READ, AlertType.ASSISTANT_DRAFT_WAITING])('Ask AI has one switch for its notices: %s', (type) => {
    const notice = { module: NotificationModule.SYSTEM, type };
    expect([pushAllowed(null, notice), pushAllowed(on, notice), pushAllowed({ ...on, assistantNotices: false }, notice), pushAllowed({ ...on, pushEnabled: false }, notice)]).toEqual([true, true, false, false]);
    expect(pushAllowed({ ...on, assistantNotices: false }, lowStock)).toBe(true);
  });
  it('the notices of Ask AI ring at night too, and every build of the phone app lists them', () => {
    const kinds = [AlertType.ASSISTANT_PAPER_READ, AlertType.ASSISTANT_DRAFT_WAITING];
    expect(kinds.filter(waitsForMorning)).toEqual([]);
    expect(hiddenInPhoneApp({ showsHr: false, showsCrm: false }).filter((type) => kinds.some((kind) => kind === type))).toEqual([]);
  });
  it('approvals are pushed even when the purchase-order switch is off', () => expect(pushAllowed({ ...on, poApprovalRequired: false }, approval)).toBe(true));
  it('kinds without a switch are pushed', () => expect(pushAllowed(on, { module: NotificationModule.SYSTEM, type: AlertType.PERIOD_LOCK_REMINDER })).toBe(true));

  const kindsOf = (start: string) => Object.values(AlertType).filter((type) => type.startsWith(start)).sort();

  const ofTheCrm = [...kindsOf('CRM_'), ...kindsOf('LEAD_')];

  it('knows every notice of the CRM, and pushes them unless "push" is off', () => {
    expect(Object.values(AlertType).filter(isCrmNotice).sort()).toEqual([...ofTheCrm].sort());
    for (const type of ofTheCrm) {
      const notice = { module: NotificationModule.CRM, type };
      expect([pushAllowed(null, notice), pushAllowed(on, notice), pushAllowed({ ...on, pushEnabled: false }, notice)]).toEqual([true, true, false]);
    }
  });

  it('pushes HR notices, which have no switch of their own, unless "push" is off', () => {
    for (const type of kindsOf('HR_')) {
      for (const module of [NotificationModule.SYSTEM, NotificationModule.APPROVAL]) {
        expect([pushAllowed(null, { module, type }), pushAllowed(on, { module, type }), pushAllowed({ ...on, pushEnabled: false }, { module, type })]).toEqual([true, true, false]);
      }
    }
  });

  it('hides the notices of HR and of the CRM from a build without their pages and from who may not open them', () => {
    expect(hiddenInPhoneApp({ showsHr: false, showsCrm: false }).sort()).toEqual([...kindsOf('HR_'), ...ofTheCrm].sort());
    expect(hiddenInPhoneApp({ showsHr: true, showsCrm: false }).sort()).toEqual([...ofTheCrm].sort());
    expect(hiddenInPhoneApp({ showsHr: false, showsCrm: true }).sort()).toEqual(kindsOf('HR_'));
    expect(hiddenInPhoneApp({ showsHr: true, showsCrm: true })).toEqual([]);
  });

  it('low stock waits for the morning, and of HR all but a changed bank account; nothing else waits', () => {
    expect(Object.values(AlertType).filter(waitsForMorning).sort()).toEqual(['CRITICAL_STOCK', 'HR_PAY_CHANGED', 'HR_STAFF_CHANGED', 'HR_WAITING', 'LOW_STOCK']);
  });

  it('still pushes the other approvals, a CRM deal approval among them', () => {
    expect(pushAllowed(null, approval)).toBe(true);
    expect(pushAllowed(on, { module: NotificationModule.APPROVAL, type: AlertType.PURCHASE_ORDER_APPROVED })).toBe(true);
  });
});

describe('Expo push client (mobile A12)', () => {
  it('recognises Expo tokens only', () => {
    expect(isExpoPushToken(TOKEN_A)).toBe(true);
    expect(isExpoPushToken('ExpoPushToken[cccccccccccccccccccc]')).toBe(true);
    expect(isExpoPushToken('fcm-raw-token')).toBe(false);
    expect(isExpoPushToken(null)).toBe(false);
  });

  it('sends in batches of 100 with the access token, and reads each answer in order', async () => {
    const calls: Array<{ url: string; headers: Record<string, string>; body: ExpoMessage[] }> = [];
    const fetchFn = jest.fn(async (url: string, init: { headers: Record<string, string>; body: string }) => {
      const body = JSON.parse(init.body) as ExpoMessage[];
      calls.push({ url, headers: init.headers, body });
      return {
        ok: true,
        status: 200,
        json: async () => ({ data: body.map((m) => (m.to === TOKEN_B ? { status: 'error', message: 'gone', details: { error: 'DeviceNotRegistered' } } : { status: 'ok', id: 'x' })) }),
      };
    });
    const client = new ExpoPushClient({ accessToken: 'secret' }, fetchFn as never);
    const results = await client.send([...Array.from({ length: 150 }, () => message(TOKEN_A)), message(TOKEN_B)]);
    expect(calls.map((c) => c.body.length)).toEqual([100, 51]);
    expect(calls[0].url).toBe('https://exp.host/--/api/v2/push/send');
    expect(calls[0].headers.authorization).toBe('Bearer secret');
    expect(results.filter((r) => r.ok)).toHaveLength(150);
    expect(results[150]).toEqual({ token: TOKEN_B, ok: false, gone: true, error: 'DeviceNotRegistered' });
  });

  it('keeps the ticket of an accepted message and asks for its receipt beside the send address', async () => {
    const calls: string[] = [];
    const fetchFn = jest.fn(async (url: string, init: { body: string }) => {
      calls.push(url);
      const body = JSON.parse(init.body) as ExpoMessage[] | { ids: string[] };
      const answer = Array.isArray(body)
        ? body.map((_m, i) => ({ status: 'ok', id: `ticket-${i}` }))
        : {
            'ticket-0': { status: 'ok' },
            'ticket-1': { status: 'error', message: 'bad key', details: { error: 'InvalidCredentials' } },
          };
      return { ok: true, status: 200, json: async () => ({ data: answer }) };
    });
    const client = new ExpoPushClient({}, fetchFn as never);
    expect(await client.send([message(TOKEN_A), message(TOKEN_B)])).toEqual([
      { token: TOKEN_A, ok: true, gone: false, id: 'ticket-0' },
      { token: TOKEN_B, ok: true, gone: false, id: 'ticket-1' },
    ]);
    // A receipt Expo does not have yet ('ticket-2') is simply not in the answer.
    expect(await client.getReceipts(['ticket-0', 'ticket-1', 'ticket-2'])).toEqual([
      { id: 'ticket-0', ok: true, gone: false },
      { id: 'ticket-1', ok: false, gone: false, error: 'InvalidCredentials' },
    ]);
    expect(calls).toEqual(['https://exp.host/--/api/v2/push/send', 'https://exp.host/--/api/v2/push/getReceipts']);
  });

  it('asks for receipts in batches, at the stand-in address when one is set', async () => {
    const calls: Array<{ url: string; ids: string[] }> = [];
    const fetchFn = jest.fn(async (url: string, init: { body: string }) => {
      calls.push({ url, ids: (JSON.parse(init.body) as { ids: string[] }).ids });
      return { ok: true, status: 200, json: async () => ({ data: {} }) };
    });
    await new ExpoPushClient({ url: 'http://127.0.0.1:4010/push' }, fetchFn as never).getReceipts(Array.from({ length: 301 }, (_, i) => `t${i}`));
    expect(calls.map((c) => [c.url, c.ids.length])).toEqual([
      ['http://127.0.0.1:4010/getReceipts', 300],
      ['http://127.0.0.1:4010/getReceipts', 1],
    ]);
  });

  it('throws when Expo refuses the request, so the job retries', async () => {
    const client = new ExpoPushClient({}, (async () => ({ ok: false, status: 503, json: async () => ({}) })) as never);
    await expect(client.send([message(TOKEN_A)])).rejects.toThrow('503');
  });
});

describe('PushService (mobile A12)', () => {
  const config = (value?: string) => new ConfigService(value === undefined ? {} : { PUSH_PROVIDER: value });

  it('is off unless PUSH_PROVIDER=expo', () => {
    expect(pushEnabled(config())).toBe(false);
    expect(pushEnabled(config(''))).toBe(false);
    expect(pushEnabled(config('expo'))).toBe(true);
  });

  it('queues nothing while off, and never throws when the queue fails', async () => {
    const queue = { add: jest.fn() };
    await new PushService(queue as never, config()).queueFor(['n1']);
    expect(queue.add).not.toHaveBeenCalled();
    queue.add.mockRejectedValueOnce(new Error('redis down'));
    await expect(new PushService(queue as never, config('expo')).queueFor(['n1'])).resolves.toBeUndefined();
    expect(queue.add).toHaveBeenCalledWith('send', { notificationIds: ['n1'] }, expect.objectContaining({ attempts: 4 }));
  });
});

describe('PushProcessor (mobile A12)', () => {
  const lowStock = (id: string, userId: string) => ({ id, userId, companyId: 'co', module: NotificationModule.INVENTORY, type: AlertType.LOW_STOCK, deepLink: `/products/${id}` });

  function setup(opts: { prefs?: unknown[]; devices?: unknown[]; sessions?: unknown[] } = {}) {
    const prisma = {
      notification: { findMany: jest.fn().mockResolvedValue([lowStock('n1', 'u1'), lowStock('n2', 'u2')]) },
      notificationPreference: { findMany: jest.fn().mockResolvedValue(opts.prefs ?? []) },
      deviceRegistration: {
        findMany: jest.fn().mockResolvedValue(opts.devices ?? [
          { userId: 'u1', deviceId: 'phone-1', pushToken: TOKEN_A, capabilities: [] },
          { userId: 'u1', deviceId: 'phone-old', pushToken: TOKEN_B, capabilities: [] },
          { userId: 'u2', deviceId: 'phone-2', pushToken: 'not-an-expo-token', capabilities: [] },
        ]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      session: { findMany: jest.fn().mockResolvedValue(opts.sessions ?? [{ userId: 'u1', deviceId: 'phone-1' }, { userId: 'u2', deviceId: 'phone-2' }]) },
    };
    const client = { send: jest.fn(async (messages: ExpoMessage[]) => messages.map((m) => ({ token: m.to, ok: true, gone: false }))) };
    return { prisma, client, processor: new PushProcessor(prisma as never, new ConfigService({})) };
  }

  it('sends only to phones still signed in, with the fixed text and the screen to open', async () => {
    const { processor, client, prisma } = setup();
    const outcome = await processor.send(['n1', 'n2'], client);
    // The HR app has its own sessions and no Expo push.
    expect(prisma.session.findMany.mock.calls[0][0].where).toMatchObject({ client: 'mobile-app' });
    expect(client.send).toHaveBeenCalledWith([
      { to: TOKEN_A, title: 'Stock is running low', body: 'Open SoftdigitIMS to see it.', data: { notificationId: 'n1', companyId: 'co', deepLink: '/products/n1' }, sound: 'default', priority: 'high' },
    ]);
    // phone-old has no live sign-in; u2's token is not an Expo token.
    expect(outcome).toEqual({ sent: 1, failed: 0, removed: 0, skipped: 1 });
  });

  it('follows the person’s settings', async () => {
    const { processor, client } = setup({ prefs: [{ userId: 'u1', pushEnabled: true, lowStockAlert: false }] });
    const outcome = await processor.send(['n1', 'n2'], client);
    expect(client.send).not.toHaveBeenCalled();
    expect(outcome.skipped).toBe(2);
  });

  it('clears tokens Expo says are gone', async () => {
    const { processor, prisma } = setup();
    const client = { send: jest.fn(async (messages: ExpoMessage[]) => messages.map((m) => ({ token: m.to, ok: false, gone: true, error: 'DeviceNotRegistered' }))) };
    const outcome = await processor.send(['n1'], client);
    expect(prisma.deviceRegistration.updateMany).toHaveBeenCalledWith({ where: { pushToken: { in: [TOKEN_A] } }, data: { pushToken: null } });
    expect(outcome).toMatchObject({ sent: 0, failed: 1, removed: 1 });
  });

  it('names the record the notice is about', async () => {
    const { processor, prisma, client } = setup();
    prisma.notification.findMany.mockResolvedValueOnce([{ ...lowStock('n1', 'u1'), deepLink: null, referenceType: 'product', referenceId: 'p-9' }]);
    await processor.send(['n1'], client);
    expect(client.send.mock.calls[0][0][0].data).toEqual({ notificationId: 'n1', companyId: 'co', referenceType: 'product', referenceId: 'p-9' });
    expect(prisma.notification.findMany.mock.calls[0][0].select).toMatchObject({ referenceType: true, referenceId: true });
  });

  it('asks later for the receipts of what Expo accepted, and a queue fault does not fail the send', async () => {
    const { prisma } = setup();
    // One that rings at any hour: with a queue, low stock waits for the morning.
    const received = ['u1', 'u2'].map((userId, i) => ({ ...lowStock(`n${i + 1}`, userId), module: NotificationModule.GOODS_RECEIPT, type: AlertType.GOODS_RECEIPT_CREATED }));
    prisma.notification.findMany.mockResolvedValue(received);
    const queue = { add: jest.fn() };
    const processor = new PushProcessor(prisma as never, new ConfigService({}), undefined, queue as never);
    const client = { send: jest.fn(async (messages: ExpoMessage[]) => messages.map((m, i) => ({ token: m.to, ok: true, gone: false, id: `ticket-${i}` }))) };
    await processor.send(['n1', 'n2'], client);
    // The empty list keeps a worker of an earlier build, which reads every job as a send, from matching any notification.
    expect(queue.add).toHaveBeenCalledWith('receipts', { notificationIds: [], tickets: [{ id: 'ticket-0', token: TOKEN_A }] }, expect.objectContaining({ delay: RECEIPT_DELAY_MS }));

    queue.add.mockRejectedValueOnce(new Error('redis down'));
    await expect(processor.send(['n1', 'n2'], client)).resolves.toMatchObject({ sent: 1, failed: 0 });
  });

  it('clears the tokens receipts report gone, and counts the other refusals for the office', async () => {
    const { prisma } = setup();
    const signals = { note: jest.fn() };
    const processor = new PushProcessor(prisma as never, new ConfigService({}), signals as never);
    const client = {
      getReceipts: jest.fn().mockResolvedValue([
        { id: 'a', ok: true, gone: false },
        { id: 'b', ok: false, gone: true, error: 'DeviceNotRegistered' },
        { id: 'c', ok: false, gone: false, error: 'InvalidCredentials' },
      ]),
    };
    const outcome = await processor.readReceipts([{ id: 'a', token: TOKEN_A }, { id: 'b', token: TOKEN_B }, { id: 'c', token: TOKEN_A }], client);
    expect(client.getReceipts).toHaveBeenCalledWith(['a', 'b', 'c']);
    expect(outcome).toEqual({ delivered: 1, failed: 2, removed: 1 });
    expect(prisma.deviceRegistration.updateMany).toHaveBeenCalledWith({ where: { pushToken: { in: [TOKEN_B] } }, data: { pushToken: null } });
    expect(signals.note).toHaveBeenCalledWith('push_failed', 1);
  });

  it('reads receipts only for the receipts job, and not once push is switched off', async () => {
    const { prisma } = setup();
    const processor = new PushProcessor(prisma as never, new ConfigService({}));
    const send = jest.spyOn(processor, 'send').mockResolvedValue({ sent: 0, failed: 0, removed: 0, skipped: 0 });
    const read = jest.spyOn(processor, 'readReceipts').mockResolvedValue({ delivered: 0, failed: 0, removed: 0 });
    await processor.process({ name: 'send', data: { notificationIds: ['n1'] } } as never);
    expect(send).toHaveBeenCalledWith(['n1'], expect.anything(), { waited: false });
    await processor.process({ name: 'receipts', data: { tickets: [{ id: 'a', token: TOKEN_A }] } } as never);
    expect(read).not.toHaveBeenCalled();
    const on = new PushProcessor(prisma as never, new ConfigService({ PUSH_PROVIDER: 'expo' }));
    const readOn = jest.spyOn(on, 'readReceipts').mockResolvedValue({ delivered: 1, failed: 0, removed: 0 });
    await on.process({ name: 'receipts', data: { tickets: [{ id: 'a', token: TOKEN_A }] } } as never);
    expect(readOn).toHaveBeenCalledWith([{ id: 'a', token: TOKEN_A }], expect.anything());
  });

  it('skips notifications already read or gone', async () => {
    const { processor, prisma, client } = setup();
    prisma.notification.findMany.mockResolvedValueOnce([]);
    expect(await processor.send(['n1'], client)).toEqual({ sent: 0, failed: 0, removed: 0, skipped: 0 });
    expect(prisma.notification.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: { in: ['n1'] }, isRead: false, status: { not: NotificationStatus.DELETED } } }));
  });
});

describe('pushes about low stock', () => {
  const notice = (id: string, more: Record<string, unknown> = {}) => ({ id, userId: 'owner', companyId: 'co', module: NotificationModule.INVENTORY, type: AlertType.LOW_STOCK, deepLink: `/products/${id}`, ...more });

  function setup({ queue }: { queue?: { add: jest.Mock } } = {}) {
    const prisma = {
      notification: { findMany: jest.fn() },
      tenantRegionalSettings: { findUnique: jest.fn().mockResolvedValue({ timeZone: 'Asia/Kolkata' }) },
      notificationPreference: { findMany: jest.fn().mockResolvedValue([]) },
      deviceRegistration: {
        findMany: jest.fn().mockResolvedValue([['owner', TOKEN_A], ['buyer', TOKEN_B]].map(([userId, pushToken]) => ({ userId, deviceId: `of-${userId}`, pushToken, capabilities: [] }))),
        updateMany: jest.fn(),
      },
      session: { findMany: jest.fn().mockResolvedValue(['owner', 'buyer'].map((userId) => ({ userId, deviceId: `of-${userId}` }))) },
    };
    const kept = new Map<string, string>();
    const redis = {
      set: jest.fn(async (key: string, value: string, _ex: 'EX', _seconds: number, _nx: 'NX') => (kept.has(key) ? null : (kept.set(key, value), 'OK'))),
      get: jest.fn(async (key: string) => kept.get(key) ?? null),
    };
    const client = { send: jest.fn(async (messages: ExpoMessage[]) => messages.map((m) => ({ token: m.to, ok: true, gone: false }))) };
    const processor = new PushProcessor(prisma as never, new ConfigService({}), undefined, queue as never, undefined, redis as never);
    /** The notices that rang, each sent in a job of its own. */
    const ring = async (...notices: ReturnType<typeof notice>[]) => {
      client.send.mockClear();
      for (const one of notices) {
        prisma.notification.findMany.mockResolvedValueOnce([one]);
        await processor.send([one.id], client);
      }
      return client.send.mock.calls.flatMap(([messages]) => messages.map(({ data }) => data.notificationId));
    };
    return { prisma, kept, redis, client, processor, ring };
  }

  it('ring once an hour for each person and company, whatever the product', async () => {
    const { ring, redis, kept } = setup();
    expect(await ring(notice('rice'), notice('dal'), notice('salt', { type: AlertType.CRITICAL_STOCK }))).toEqual(['rice']);
    expect(redis.set).toHaveBeenCalledWith('push:low-stock:co:owner', 'rice', 'EX', LOW_STOCK_PUSH_EVERY_S, 'NX');
    expect(await ring(notice('tea', { userId: 'buyer' }), notice('oil', { companyId: 'other' }))).toEqual(['tea', 'oil']);
    // Everything else rings as before, and the hour is over when Redis has forgotten it.
    expect(await ring(notice('gr', { module: NotificationModule.GOODS_RECEIPT, type: AlertType.GOODS_RECEIPT_CREATED }))).toEqual(['gr']);
    kept.clear();
    expect(await ring(notice('dal'))).toEqual(['dal']);
  });

  it('wait for seven in the morning at night, and then ring once for all of them', async () => {
    const queue = { add: jest.fn() };
    const { prisma, client, processor, redis } = setup({ queue });
    const night = new Date('2027-01-04T23:15:00+05:30');
    const all = [notice('rice'), notice('dal', { type: AlertType.CRITICAL_STOCK })];
    for (const one of all) {
      prisma.notification.findMany.mockResolvedValueOnce([one]);
      await processor.send([one.id], client, { now: night });
    }
    expect(client.send).not.toHaveBeenCalled();
    // The hour of the morning is not taken by the night.
    expect(redis.set).not.toHaveBeenCalled();
    const untilSeven = new Date('2027-01-05T07:00:00+05:30').getTime() - night.getTime();
    expect(queue.add.mock.calls.map(([, data, { jobId, delay }]) => [data, jobId, delay])).toEqual(['rice', 'dal'].map((id) => [{ notificationIds: [id], waited: true }, `morning-${id}`, untilSeven]));

    for (const one of all) {
      prisma.notification.findMany.mockResolvedValueOnce([one]);
      await processor.send([one.id], client, { waited: true });
    }
    expect(client.send.mock.calls.flatMap(([messages]) => messages.map(({ data }) => data.notificationId))).toEqual(['rice']);
  });

  it('take the hour only when a push really goes out', async () => {
    const { ring, prisma, redis } = setup();
    prisma.notificationPreference.findMany.mockResolvedValueOnce([{ userId: 'owner', pushEnabled: true, lowStockAlert: false }]);
    expect(await ring(notice('rice'))).toEqual([]);
    prisma.session.findMany.mockResolvedValueOnce([]);
    expect(await ring(notice('rice'))).toEqual([]);
    expect(redis.set).not.toHaveBeenCalled();
    expect(await ring(notice('dal'))).toEqual(['dal']);
  });

  it('ring when the job runs again because Expo did not answer, and when Redis does not', async () => {
    const { ring, client, redis } = setup();
    client.send.mockRejectedValueOnce(new Error('503'));
    await expect(ring(notice('rice'))).rejects.toThrow('503');
    expect(await ring(notice('rice'), notice('dal'))).toEqual(['rice']);
    redis.set.mockRejectedValueOnce(new Error('connection is closed'));
    expect(await ring(notice('salt'))).toEqual(['salt']);
  });
});

describe('pushes about HR', () => {
  const india = (time: string) => new Date(`2026-12-24T${time}+05:30`);
  const [DAY, NIGHT] = [india('11:00:00'), india('22:30:00')];
  const notice = (id: string, type: AlertType, more: Record<string, unknown> = {}) => ({ id, userId: 'owner', companyId: 'co', module: NotificationModule.SYSTEM, type, deepLink: '/hr/approvals?for=owner', ...more });
  const phone = (deviceId: string, pushToken: string, capabilities: string[]) => ({ userId: 'owner', deviceId, pushToken, capabilities });
  const isNewBuild = ['onboarding', 'hr'];

  function setup({ notices, devices = [phone('new', TOKEN_A, isNewBuild)], opensHr = [{ companyId: 'co', userId: 'owner' }] }: { notices: unknown[]; devices?: ReturnType<typeof phone>[]; opensHr?: unknown[] }) {
    const prisma = {
      notification: { findMany: jest.fn().mockResolvedValue(notices) },
      notificationPreference: { findMany: jest.fn().mockResolvedValue([]) },
      deviceRegistration: { findMany: jest.fn().mockResolvedValue(devices), updateMany: jest.fn() },
      session: { findMany: jest.fn().mockResolvedValue(devices.map(({ userId, deviceId }) => ({ userId, deviceId }))) },
      companyMembership: { findMany: jest.fn().mockResolvedValue(opensHr) },
      tenantRegionalSettings: { findUnique: jest.fn().mockResolvedValue({ timeZone: 'Asia/Kolkata' }) },
      hrPayChange: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const queue = { add: jest.fn() };
    const client = { send: jest.fn(async (messages: ExpoMessage[]) => messages.map((m) => ({ token: m.to, ok: true, gone: false }))) };
    const processor = new PushProcessor(prisma as never, new ConfigService({ PUSH_PROVIDER: 'expo' }), undefined, queue as never);
    const sent = () => client.send.mock.calls.flatMap(([messages]) => messages.map(({ to, title, data }) => [to, title, data.notificationId]));
    return { prisma, queue, client, processor, sent };
  }

  it('reach only the phones whose app has the HR pages, and the same person’s older build gets everything else', async () => {
    const { processor, client, sent } = setup({
      notices: [notice('w', AlertType.HR_WAITING), notice('s', AlertType.LOW_STOCK, { deepLink: '/products/p' })],
      devices: [phone('new', TOKEN_A, isNewBuild), phone('old', TOKEN_B, ['onboarding'])],
    });
    await processor.send(['w', 's'], client, { now: DAY });
    expect(sent()).toEqual([[TOKEN_A, 'Something waits for you in HR', 'w'], [TOKEN_A, 'Stock is running low', 's'], [TOKEN_B, 'Stock is running low', 's']]);
  });

  it('show a fixed phrase, never what the notice says', async () => {
    const { processor, client } = setup({ notices: [notice('b', AlertType.HR_BANK_CHANGED, { title: 'Bank details changed', message: 'Meena changed the bank details of Ravi' })] });
    await processor.send(['b'], client, { now: DAY });
    expect(client.send.mock.calls[0][0]).toEqual([
      { to: TOKEN_A, title: 'Bank details of staff were changed', body: 'Open SoftdigitIMS to see it.', data: { notificationId: 'b', companyId: 'co', deepLink: '/hr/approvals?for=owner' }, sound: 'default', priority: 'high' },
    ]);
  });

  it('go only to an Owner or somebody who works for HR at that moment, in the company of the notice', async () => {
    const { processor, client, prisma, sent } = setup({ notices: [notice('w', AlertType.HR_WAITING), notice('x', AlertType.HR_WAITING, { companyId: 'other' })] });
    expect(await processor.send(['w', 'x'], client, { now: DAY })).toMatchObject({ sent: 1, skipped: 1 });
    expect(sent().map(([, , id]) => id)).toEqual(['w']);
    expect(prisma.companyMembership.findMany.mock.calls[0][0].where).toMatchObject({
      status: 'ACTIVE', user: { isActive: true, deletedAt: null }, companyId: { in: ['co', 'other'] }, userId: { in: ['owner'] },
      OR: [{ role: { name: RoleName.OWNER } }, { isHr: true, OR: [{ workEndedAt: null }, { workEndedAt: { gt: DAY } }] }],
    });

    const lost = setup({ notices: [notice('w', AlertType.HR_WAITING)], opensHr: [] });
    expect(await lost.processor.send(['w'], lost.client, { now: DAY })).toMatchObject({ sent: 0, skipped: 1 });
    expect(lost.client.send).not.toHaveBeenCalled();
  });

  it('wait at night until 07:00, each under one name, while a bank account and everything else ring', async () => {
    const { processor, client, queue, sent } = setup({
      notices: [notice('w', AlertType.HR_WAITING), notice('p', AlertType.HR_PAY_CHANGED), notice('b', AlertType.HR_BANK_CHANGED), notice('g', AlertType.GOODS_RECEIPT_CREATED)],
    });
    await processor.send(['w', 'p', 'b', 'g'], client, { now: NIGHT });
    expect(sent().map(([, , id]) => id)).toEqual(['b', 'g']);
    const untilSeven = new Date('2026-12-25T07:00:00+05:30').getTime() - NIGHT.getTime();
    expect(queue.add.mock.calls).toEqual(['w', 'p'].map((id) => ['send', { notificationIds: [id], waited: true }, expect.objectContaining({ jobId: `morning-${id}`, delay: untilSeven, attempts: 4 })]));
  });

  it('are kept before anything is sent, so a failed send keeps them once and sends the rest again', async () => {
    const { processor, client, queue } = setup({ notices: [notice('w', AlertType.HR_WAITING), notice('b', AlertType.HR_BANK_CHANGED)] });
    client.send.mockRejectedValueOnce(new Error('Expo is away'));
    await expect(processor.send(['w', 'b'], client, { now: NIGHT })).rejects.toThrow('Expo is away');
    await processor.send(['w', 'b'], client, { now: NIGHT });
    expect(new Set(queue.add.mock.calls.map(([, , { jobId }]) => jobId))).toEqual(new Set(['morning-w']));

    queue.add.mockRejectedValueOnce(new Error('redis down'));
    client.send.mockClear();
    await expect(processor.send(['w', 'b'], client, { now: NIGHT })).rejects.toThrow('redis down');
    expect(client.send).not.toHaveBeenCalled();
  });

  it('go out in the morning whatever the clock says, and not when it was read meanwhile or push was switched off', async () => {
    const waited = { name: 'send', data: { notificationIds: ['w'], waited: true } } as never;
    const { processor, client, queue, sent, prisma } = setup({ notices: [notice('w', AlertType.HR_WAITING)] });
    await processor.send(['w'], client, { waited: true, now: india('06:59:59') });
    expect(sent().map(([, , id]) => id)).toEqual(['w']);
    expect(queue.add).not.toHaveBeenCalled();

    client.send.mockClear();
    prisma.notification.findMany.mockResolvedValueOnce([]);
    await processor.send(['w'], client, { waited: true });
    expect(client.send).not.toHaveBeenCalled();

    const send = jest.spyOn(processor, 'send').mockResolvedValue({ sent: 1, failed: 0, removed: 0, skipped: 0 });
    await processor.process(waited);
    expect(send).toHaveBeenCalledWith(['w'], expect.anything(), { waited: true });
    const off = new PushProcessor(prisma as never, new ConfigService({}), undefined, queue as never);
    expect(await off.process(waited)).toEqual({ sent: 0, failed: 0, removed: 0, skipped: 1 });
  });

  it('leave out in the morning a change of pay that the Owner decided in the night, and tell the others', async () => {
    const asks = (id: string, time: string) => notice(id, AlertType.HR_PAY_CHANGED, { module: NotificationModule.APPROVAL, createdAt: india(time) });
    const notices = [asks('first', '21:30:00'), asks('second', '23:00:00'), notice('made', AlertType.HR_PAY_CHANGED, { createdAt: india('21:30:00') })];
    const { processor, client, prisma, sent } = setup({ notices });
    prisma.hrPayChange.findMany.mockResolvedValueOnce([{ companyId: 'co', askedAt: india('22:59:30') }, { companyId: 'other', askedAt: india('20:00:00') }]);
    await processor.send(['first', 'second', 'made'], client, { waited: true });
    expect(sent().map(([, , id]) => id)).toEqual(['second', 'made']);
    expect(prisma.hrPayChange.findMany.mock.calls[0][0].where).toEqual({ companyId: { in: ['co'] }, state: 'WAITING', kind: { in: ['PAY_SET', 'PAY_END'] } });

    client.send.mockClear();
    await processor.send(['first', 'second', 'made'], client, { waited: true });
    expect(sent().map(([, , id]) => id)).toEqual(['made']);
  });
});

describe('pushes about the CRM', () => {
  const notice = (id: string, more: Record<string, unknown> = {}) => ({ id, userId: 'seller', companyId: 'co', module: NotificationModule.CRM, type: AlertType.LEAD_FOLLOW_UP_DUE, title: 'Follow up: Ravi Kumar', message: 'Send the price first', deepLink: '/crm/leads/l1', ...more });
  const phone = (deviceId: string, pushToken: string, capabilities: string[]) => ({ userId: 'seller', deviceId, pushToken, capabilities });
  const sales = (permissions: string[]) => ({ companyId: 'co', userId: 'seller', defaultShopId: 's1', role: { name: RoleName.SALES, permissions } });

  function setup({ member = sales(['crm_lead:read']), on = true, devices = [phone('new', TOKEN_A, ['onboarding', 'hr', 'crm'])], notices = [notice('f')] }: { member?: unknown; on?: boolean; devices?: ReturnType<typeof phone>[]; notices?: unknown[] } = {}) {
    const prisma = {
      notification: { findMany: jest.fn().mockResolvedValue(notices) },
      notificationPreference: { findMany: jest.fn().mockResolvedValue([]) },
      deviceRegistration: { findMany: jest.fn().mockResolvedValue(devices), updateMany: jest.fn() },
      session: { findMany: jest.fn().mockResolvedValue(devices.map(({ userId, deviceId }) => ({ userId, deviceId }))) },
      companyMembership: { findMany: jest.fn().mockResolvedValue(member ? [member] : []) },
      systemSetting: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    const modules = { isEnabled: jest.fn().mockResolvedValue(on) };
    const client = { send: jest.fn(async (messages: ExpoMessage[]) => messages.map((m) => ({ token: m.to, ok: true, gone: false }))) };
    const processor = new PushProcessor(prisma as never, new ConfigService({}), undefined, undefined, modules as never);
    return { prisma, modules, client, processor };
  }

  it('open the lead, and never say who the customer is or what was planned', async () => {
    const { processor, client, modules } = setup();
    expect(await processor.send(['f'], client)).toMatchObject({ sent: 1, skipped: 0 });
    expect(client.send.mock.calls[0][0]).toEqual([
      { to: TOKEN_A, title: 'A follow-up is due', body: 'Open SoftdigitIMS to see it.', data: { notificationId: 'f', companyId: 'co', deepLink: '/crm/leads/l1' }, sound: 'default', priority: 'high' },
    ]);
    expect(modules.isEnabled).toHaveBeenCalledWith('co', 's1', 'crm');
  });

  it('reach only the phones whose app has the CRM pages', async () => {
    const { processor, client } = setup({ devices: [phone('new', TOKEN_A, ['onboarding', 'crm']), phone('old', TOKEN_B, ['onboarding', 'hr'])] });
    await processor.send(['f'], client);
    expect(client.send.mock.calls[0][0].map(({ to }) => to)).toEqual([TOKEN_A]);
  });

  it('go to nobody without the right, who left, or once the CRM is switched off', async () => {
    for (const refused of [setup({ member: sales(['shop:read']) }), setup({ member: null }), setup({ on: false })]) {
      expect(await refused.processor.send(['f'], refused.client)).toMatchObject({ sent: 0, skipped: 1 });
      expect(refused.client.send).not.toHaveBeenCalled();
    }
  });

  it('ask nothing about the CRM for other notices', async () => {
    const { processor, client, prisma, modules } = setup({ notices: [notice('s', { type: AlertType.LOW_STOCK, module: NotificationModule.INVENTORY })] });
    expect(await processor.send(['s'], client)).toMatchObject({ sent: 1 });
    expect([prisma.companyMembership.findMany, modules.isEnabled].map((asked) => asked.mock.calls)).toEqual([[], []]);
  });
});

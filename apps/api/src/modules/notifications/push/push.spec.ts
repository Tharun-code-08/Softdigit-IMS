import { AlertType, NotificationModule } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { ExpoPushClient, isExpoPushToken, type ExpoMessage } from './expo-push.client';
import { pushAllowed, pushTextFor } from './push-text';
import { PushProcessor, PushService, pushEnabled } from './push.service';

const TOKEN_A = 'ExponentPushToken[aaaaaaaaaaaaaaaaaaaa]';
const TOKEN_B = 'ExponentPushToken[bbbbbbbbbbbbbbbbbbbb]';
const message = (to: string): ExpoMessage => ({ to, title: 't', body: 'b', data: {}, sound: 'default', priority: 'high' });

describe('push text (mobile A12)', () => {
  it('never uses the notification’s own words: a fixed phrase per kind', () => {
    expect(pushTextFor({ module: NotificationModule.PURCHASE_ORDER, type: AlertType.PURCHASE_ORDER_CREATED })).toEqual({ title: 'New purchase order', body: 'Open SoftdigitIMS to see it.' });
    expect(pushTextFor({ module: NotificationModule.INVENTORY, type: AlertType.LOW_STOCK }).title).toBe('Stock is running low');
    // Support replies (release 9 follow-up): the lock screen shows that support replied, never the reply.
    expect(pushTextFor({ module: NotificationModule.SYSTEM, type: AlertType.SUPPORT_REPLY })).toEqual({ title: 'SoftDigit support replied', body: 'Open SoftdigitIMS to see it.' });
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
  const on = { pushEnabled: true, grCreated: true, grApproved: true, grRejected: true, poApprovalRequired: true, poApproved: true, poRejected: true, lowStockAlert: true, transferCompleted: true, inventoryAdjustment: true, loginAlert: true, deviceAlert: true };
  const lowStock = { module: NotificationModule.INVENTORY, type: AlertType.LOW_STOCK };
  const approval = { module: NotificationModule.APPROVAL, type: AlertType.PURCHASE_ORDER_CREATED };

  it('no saved settings = defaults (on)', () => expect(pushAllowed(null, lowStock)).toBe(true));
  it('"push" off stops everything, approvals too', () => {
    expect(pushAllowed({ ...on, pushEnabled: false }, lowStock)).toBe(false);
    expect(pushAllowed({ ...on, pushEnabled: false }, approval)).toBe(false);
  });
  it('a kind’s own switch', () => expect(pushAllowed({ ...on, lowStockAlert: false }, lowStock)).toBe(false));
  it('approvals are pushed even when the purchase-order switch is off', () => expect(pushAllowed({ ...on, poApprovalRequired: false }, approval)).toBe(true));
  it('kinds without a switch are pushed', () => expect(pushAllowed(on, { module: NotificationModule.SYSTEM, type: AlertType.PERIOD_LOCK_REMINDER })).toBe(true));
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
          { userId: 'u1', deviceId: 'phone-1', pushToken: TOKEN_A },
          { userId: 'u1', deviceId: 'phone-old', pushToken: TOKEN_B },
          { userId: 'u2', deviceId: 'phone-2', pushToken: 'not-an-expo-token' },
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

  it('skips notifications already read or gone', async () => {
    const { processor, prisma, client } = setup();
    prisma.notification.findMany.mockResolvedValueOnce([]);
    expect(await processor.send(['n1'], client)).toEqual({ sent: 0, failed: 0, removed: 0, skipped: 0 });
    expect(prisma.notification.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: { in: ['n1'] }, isRead: false } }));
  });
});

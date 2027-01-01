import { RequestContextStore } from '../../../common/context/request-context';
import { NOT_IN_PHONE_APP } from '../push/push-text';
import { NotificationService } from './notification.service';

describe('the inbox of the phone app', () => {
  function setup() {
    const notification = {
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
    };
    const prisma = { notification, notificationAuditLog: { create: jest.fn() } };
    return { notification, service: new NotificationService(prisma as never) };
  }
  const from = <T>(client: string | null, fn: () => T) => RequestContextStore.run({ requestId: 'r', client }, fn);
  const hidden = [{ type: { notIn: [...NOT_IN_PHONE_APP] } }];

  it('leaves HR and CRM notices out of the list, its count and mark-all-read, beside the other filters', async () => {
    const { service, notification } = setup();
    await from('mobile-app', () => service.getNotifications('u1', 'co', { type: 'LOW_STOCK' as never }));
    const where = notification.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ AND: hidden, type: 'LOW_STOCK' });
    expect(where.OR).toHaveLength(2);
    expect(notification.count.mock.calls.map((c) => c[0].where.AND)).toEqual([hidden, hidden]);

    notification.count.mockClear();
    await from('mobile-app', () => service.getUnreadCount('u1', 'co'));
    expect(notification.count.mock.calls[0][0].where).toMatchObject({ AND: hidden, isRead: false });

    await from('mobile-app', () => service.markAllAsRead('u1', 'co'));
    expect(notification.updateMany.mock.calls[0][0].where).toEqual({ userId: 'u1', companyId: 'co', isRead: false, AND: hidden });
  });

  it('asks the same as before for the website and the HR app', async () => {
    for (const client of [null, 'hr-app']) {
      const { service, notification } = setup();
      await from(client, () => service.getNotifications('u1', 'co', {}));
      await from(client, () => service.getUnreadCount('u1', 'co'));
      await from(client, () => service.markAllAsRead('u1', 'co'));
      for (const call of [...notification.findMany.mock.calls, ...notification.count.mock.calls, ...notification.updateMany.mock.calls]) {
        expect(call[0].where).not.toHaveProperty('AND');
      }
    }
  });
});

import { RequestContextStore } from '../../../common/context/request-context';
import type { ClientCapability } from '../../../common/auth/app-session';
import { hiddenInPhoneApp } from '../push/push-text';
import { NotificationService, type Opens } from './notification.service';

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
  const from = <T>(client: string | null, fn: () => T, capabilities: ClientCapability[] = []) => RequestContextStore.run({ requestId: 'r', client, capabilities }, fn);
  const without = (showsHr: boolean, showsCrm: boolean) => [{ type: { notIn: hiddenInPhoneApp({ showsHr, showsCrm }) } }];

  it.each([
    ['a build without the pages of HR and the CRM', ['onboarding'], { hr: true, crm: true }, without(false, false)],
    ['somebody who may open neither', ['onboarding', 'hr', 'crm'], {}, without(false, false)],
    ['an Owner or HR in a build with the HR pages', ['onboarding', 'hr'], { hr: true, crm: true }, without(true, false)],
    ['somebody who may open the CRM in a build that has it', ['onboarding', 'hr', 'crm'], { crm: true }, without(false, true)],
  ] satisfies [string, ClientCapability[], Opens, unknown][])('leaves the same notices out of the list, its numbers, the unread count and mark-all-read: %s', async (_who, capabilities, opens, hidden) => {
    const { service, notification } = setup();
    await from('mobile-app', () => service.getNotifications('u1', 'co', { type: 'LOW_STOCK' as never }, opens), capabilities);
    const where = notification.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({ AND: hidden, type: 'LOW_STOCK' });
    expect(where.OR).toHaveLength(2);
    expect(notification.count.mock.calls.map((c) => c[0].where.AND)).toEqual([hidden, hidden]);

    notification.count.mockClear();
    await from('mobile-app', () => service.getUnreadCount('u1', 'co', opens), capabilities);
    expect(notification.count.mock.calls[0][0].where).toMatchObject({ AND: hidden, isRead: false });

    await from('mobile-app', () => service.markAllAsRead('u1', 'co', opens), capabilities);
    expect(notification.updateMany.mock.calls[0][0].where).toEqual({ userId: 'u1', companyId: 'co', isRead: false, AND: hidden });
  });

  it('asks the same as before for the website and the HR app', async () => {
    for (const client of [null, 'hr-app']) {
      const { service, notification } = setup();
      await from(client, () => service.getNotifications('u1', 'co', {}, { hr: true, crm: true }));
      await from(client, () => service.getUnreadCount('u1', 'co', { hr: true, crm: true }));
      await from(client, () => service.markAllAsRead('u1', 'co', { hr: true, crm: true }));
      for (const call of [...notification.findMany.mock.calls, ...notification.count.mock.calls, ...notification.updateMany.mock.calls]) {
        expect(call[0].where).not.toHaveProperty('AND');
      }
    }
  });
});

import { vi } from 'vitest';
import { businessTemplateApi } from '@/lib/business-template-api';
import { overviewApi } from '@/lib/overview-api';
import { quietTenantOverview } from './fixtures';
import { notificationsApi } from '@/lib/platform-api';
import { supportAccessApi } from '@/lib/users-api';
import { whatsAppSenderApi } from '@/lib/whatsapp-sender-api';

/**
 * Answers the two calls the signed-in shell makes on every page: the notification bell's unread count (none) and
 * the support-access banner's list (no access open), and a workspace page's summary (quiet), WhatsApp sender and business template (none). Call it in `beforeEach`, after `vi.restoreAllMocks()`, in a
 * test that renders the app past the sign-in page. A test about the bell or the banner then gives its own answer.
 */
export function mockShellCalls(): void {
  vi.spyOn(businessTemplateApi, 'get').mockResolvedValue({ template: null, options: [], behaviour: {} });
  vi.spyOn(whatsAppSenderApi, 'get').mockResolvedValue({ choice: null, current: null, options: [], platformMissing: false });
  vi.spyOn(overviewApi, 'tenant').mockResolvedValue(quietTenantOverview());
  vi.spyOn(notificationsApi, 'unreadCount').mockResolvedValue(0);
  vi.spyOn(supportAccessApi, 'list').mockResolvedValue({ items: [], meta: { nextCursor: null, limit: 10, hasMore: false } });
}

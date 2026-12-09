import { vi } from 'vitest';
import { notificationsApi } from '@/lib/platform-api';
import { supportAccessApi } from '@/lib/users-api';

/**
 * Answers the two calls the signed-in shell makes on every page: the notification bell's unread count (none) and
 * the support-access banner's list (no access open). Call it in `beforeEach`, after `vi.restoreAllMocks()`, in a
 * test that renders the app past the sign-in page. A test about the bell or the banner then gives its own answer.
 */
export function mockShellCalls(): void {
  vi.spyOn(notificationsApi, 'unreadCount').mockResolvedValue(0);
  vi.spyOn(supportAccessApi, 'list').mockResolvedValue({ items: [], meta: { nextCursor: null, limit: 10, hasMore: false } });
}

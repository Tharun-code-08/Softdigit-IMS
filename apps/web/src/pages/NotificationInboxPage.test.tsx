import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import type { FeedNotification } from '@/hooks/use-notification-feed';
import { useAuthStore } from '@/store/authStore';
import { NotificationInboxPage } from './NotificationInboxPage';

const state = {
  items: [] as FeedNotification[],
  unread: 0,
  hasMore: false,
  lastParams: null as null | { limit?: number; isRead?: boolean },
};
const markRead = vi.fn();
const markAll = vi.fn();

vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/components/shared/page-header', () => ({
  PageHeader: ({ title, description, children }: { title: string; description?: string; children?: React.ReactNode }) => (
    <header><h1>{title}</h1><p>{description}</p>{children}</header>
  ),
}));
vi.mock('@/hooks/use-notification-feed', () => ({
  useNotificationFeed: (params: { limit?: number; isRead?: boolean }) => {
    state.lastParams = params;
    const items = params.isRead === false ? state.items.filter((n) => !n.isRead) : state.items;
    return { data: { data: items, unreadCount: state.unread, hasMore: state.hasMore }, isLoading: false, isError: false, isFetching: false };
  },
  useMarkNotificationRead: () => ({ mutate: markRead }),
  useMarkAllNotificationsRead: () => ({ mutate: markAll, isPending: false }),
}));

const note = (over: Partial<FeedNotification>): FeedNotification => ({
  id: 'n1', title: 'Low stock: Sugar', message: 'Only 4 left at Headquarters', type: 'LOW_STOCK', priority: 'HIGH', module: 'INVENTORY',
  deepLink: '/stock', isRead: false, createdAt: new Date().toISOString(), ...over,
});

function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>;
}

const renderPage = () =>
  render(
    <MemoryRouter initialEntries={['/notifications']}>
      <Routes><Route path="*" element={<><NotificationInboxPage /><Where /></>} /></Routes>
    </MemoryRouter>,
  );

describe('NotificationInboxPage', () => {
  beforeEach(() => {
    state.items = [note({}), note({ id: 'n2', title: 'PO-18 approved', type: 'PURCHASE_ORDER', isRead: true, deepLink: null })];
    state.unread = 1;
    state.hasMore = false;
    useAuthStore.setState({ user: null });
    markRead.mockClear();
    markAll.mockClear();
  });

  it('lists the notifications, unread first marked, with a link to the alert settings', () => {
    renderPage();
    expect(screen.getByRole('heading', { name: 'Notifications' })).toBeInTheDocument();
    expect(screen.getByText('1 unread')).toBeInTheDocument();
    expect(screen.getByText('Low stock: Sugar')).toBeInTheDocument();
    expect(screen.getByText('PO-18 approved')).toBeInTheDocument();
    expect(screen.getAllByLabelText('Unread')).toHaveLength(1);
    expect(screen.getByRole('link', { name: /Notification settings/ })).toHaveAttribute('href', '/notifications/settings');
  });

  it('opens a notification: marks it read and goes to what it is about', () => {
    renderPage();
    fireEvent.click(screen.getByText('Low stock: Sugar'));
    expect(markRead).toHaveBeenCalledWith('n1');
    expect(screen.getByTestId('where')).toHaveTextContent('/stock');
  });

  it('shows only unread ones on the Unread tab, and marks all read', () => {
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'Unread (1)' }));
    expect(state.lastParams?.isRead).toBe(false);
    expect(screen.queryByText('PO-18 approved')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Mark all read' }));
    expect(markAll).toHaveBeenCalled();
  });

  it('says so when there is nothing to show', () => {
    state.items = [];
    state.unread = 0;
    renderPage();
    expect(screen.getByText('No notifications yet')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mark all read' })).toBeDisabled();
  });

  it.each([
    ['somebody of the shop', { role: 'SALES' }, 'New alerts about your stock, orders and approvals will show up here.'],
    ['somebody who works only for HR', { role: 'STAFF', isHr: true }, 'New messages for you will show up here.'],
  ])('promises on the empty page only what the person can get: %s', (_, user, text) => {
    useAuthStore.setState({ user: { id: 'u1', email: 'a@x.test', name: 'A', shopId: null, permissions: [], ...user } });
    state.items = [];
    state.unread = 0;
    renderPage();
    expect(screen.getByText(text)).toBeInTheDocument();
  });
});

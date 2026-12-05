import { describe, expect, it } from 'vitest';
import { noticeItems, type ServiceNotices } from './service-notices';

const data: ServiceNotices = {
  incidents: [{ id: 'i1', services: ['api'], status: 'IDENTIFIED', message: 'Reports are slow. We are fixing it.', updatedAt: '2026-12-05T10:00:00Z' }],
  maintenance: [{ id: 'm1', title: 'Database upgrade', message: 'Sign-in unavailable for 10 minutes.', services: ['database'], startsAt: '2026-12-06T02:00:00Z', endsAt: '2026-12-06T02:30:00Z', inProgress: false }],
};

describe('service notices on the phone', () => {
  it('shows incident updates first, then maintenance, with the same keys as the web', () => {
    const items = noticeItems(data, new Set());
    expect(items.map((n) => n.key)).toEqual(['i:i1:2026-12-05T10:00:00Z', 'm:m1:soon']);
    expect(items[0]).toMatchObject({ tone: 'warn', heading: 'We have found the cause and are fixing it', text: 'Reports are slow. We are fixing it.' });
    expect(items[1]).toMatchObject({ tone: 'info', heading: 'Planned maintenance: Database upgrade' });
  });

  it('hides a dismissed notice until there is a new update or the maintenance starts', () => {
    const dismissed = new Set(['i:i1:2026-12-05T10:00:00Z', 'm:m1:soon']);
    expect(noticeItems(data, dismissed)).toEqual([]);
    const later: ServiceNotices = {
      incidents: [{ ...data.incidents[0], status: 'RESOLVED', updatedAt: '2026-12-05T11:00:00Z' }],
      maintenance: [{ ...data.maintenance[0], inProgress: true }],
    };
    const items = noticeItems(later, dismissed);
    expect(items.map((n) => [n.tone, n.heading])).toEqual([
      ['ok', 'Resolved'],
      ['warn', 'Maintenance under way: Database upgrade'],
    ]);
  });

  it('shows nothing for no data or an unexpected shape', () => {
    expect(noticeItems(undefined, new Set())).toEqual([]);
    expect(noticeItems({} as ServiceNotices, new Set())).toEqual([]);
  });
});

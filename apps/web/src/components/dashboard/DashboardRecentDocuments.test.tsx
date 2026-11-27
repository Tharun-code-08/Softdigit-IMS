import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DashboardRecentDocuments, RECENT_DOCUMENT_ROWS, type RecentDocumentRow } from './DashboardRecentDocuments';

const rows: RecentDocumentRow[] = Array.from({ length: 5 }, (_, i) => ({
  id: `gi-${i}`,
  number: `GI-0000${i + 1}`,
  date: `2${i} Nov 2026`,
  detail: 'Internal use',
  status: 'POSTED',
}));

function renderCard(props: Partial<Parameters<typeof DashboardRecentDocuments>[0]> = {}) {
  return render(
    <MemoryRouter>
      <DashboardRecentDocuments title="Recent Goods Issues" rows={rows} isLoading={false} emptyText="No recent goods issues." viewAllHref="/goods-issues" {...props} />
    </MemoryRouter>,
  );
}

describe('DashboardRecentDocuments', () => {
  it('shows only the newest few rows, with a link to the full list', () => {
    renderCard();
    const card = screen.getByRole('region', { name: 'Recent Goods Issues' });
    expect(within(card).getAllByRole('listitem')).toHaveLength(RECENT_DOCUMENT_ROWS);
    expect(within(card).getByText('GI-00001')).toBeInTheDocument();
    expect(within(card).queryByText('GI-00004')).not.toBeInTheDocument();
    expect(within(card).getByRole('link', { name: 'View all' })).toHaveAttribute('href', '/goods-issues');
  });

  it('shows a one-line empty state and no link when there is nothing yet', () => {
    renderCard({ rows: [] });
    expect(screen.getByText('No recent goods issues.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'View all' })).not.toBeInTheDocument();
  });

  it('leaves out the link when the user cannot open the list', () => {
    renderCard({ viewAllHref: undefined });
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('shows placeholders while loading', () => {
    renderCard({ isLoading: true, rows: undefined });
    expect(screen.queryAllByRole('listitem')).toHaveLength(0);
    expect(screen.queryByText('No recent goods issues.')).not.toBeInTheDocument();
  });
});

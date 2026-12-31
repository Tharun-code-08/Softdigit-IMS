import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/api';
import { AssistantFeedbackPage, type FeedbackSummary } from './AssistantFeedbackPage';

const summary: FeedbackSummary & { companyId?: string } = {
  from: '2026-11-05',
  to: '2026-12-04',
  totals: { up: 30, down: 10 },
  daily: [
    { date: '2026-12-03', up: 20, down: 4 },
    { date: '2026-12-04', up: 10, down: 6 },
  ],
  reasons: [
    { reason: 'wrong_numbers', count: 5 },
    { reason: 'didnt_answer', count: 2 },
    { reason: 'too_long', count: 1 },
    { reason: 'other', count: 0 },
    { reason: 'harmful', count: 0 },
  ],
  byModel: [{ model: 'deepseek-chat', up: 30, down: 10 }],
  byPrompt: [{ promptVersion: '2026-12a', up: 30, down: 10 }],
  // Never shown even if an API sent it.
  companyId: 'NeverShowTenant',
};
const renderPage = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <AssistantFeedbackPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );

describe('Assistant feedback page', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('shows the totals, the helpful rate, reasons and the split by model and prompt', async () => {
    const get = vi.spyOn(api, 'get').mockResolvedValue({ data: { success: true, data: summary } });
    renderPage();
    const rate = (await screen.findByText('Helpful rate')).closest('div')!;
    expect(rate).toHaveTextContent('75%');
    expect(screen.getByText('Ratings').closest('div')).toHaveTextContent('40');
    expect(screen.getByText('Wrong numbers')).toBeInTheDocument();
    expect(screen.getByText('Harmful or offensive')).toBeInTheDocument();
    expect(screen.getByText('8 of 10 gave a reason')).toBeInTheDocument();
    expect(screen.getByText('deepseek-chat')).toBeInTheDocument();
    expect(screen.getByText('2026-12a')).toBeInTheDocument();
    expect(screen.queryByText(/NeverShowTenant/)).not.toBeInTheDocument();
    expect(get).toHaveBeenCalledWith('/platform/assistant-feedback', { params: { from: expect.any(String), to: expect.any(String) } });
  });

  it('gives each day its numbers on hover or focus, and as a table', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ data: { success: true, data: summary } });
    renderPage();
    const day = await screen.findByRole('button', { name: /20 helpful, 4 not helpful/ });
    fireEvent.focus(day);
    expect(screen.getByText(/: 20 helpful, 4 not helpful$/)).toBeInTheDocument();
    const table = screen.getAllByRole('table')[0];
    expect(within(table).getAllByRole('row')).toHaveLength(3);
  });

  it('asks for another period, and says when there are no ratings', async () => {
    const get = vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: { ...summary, totals: { up: 0, down: 0 }, daily: [], byModel: [], byPrompt: [], reasons: summary.reasons.map((r) => ({ ...r, count: 0 })) } },
    });
    renderPage();
    expect(await screen.findByText(/No ratings between/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '7 days' }));
    expect(screen.getByRole('button', { name: '7 days' })).toHaveAttribute('aria-pressed', 'true');
    const last = get.mock.calls.at(-1)![1] as { params: { from: string; to: string } };
    expect((Date.parse(last.params.to) - Date.parse(last.params.from)) / 86_400_000).toBe(6);
  });
});

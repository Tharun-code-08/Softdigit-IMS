import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FreeAnswersCard } from '@/components/FreeAnswersCard';
import { ToastProvider } from '@/components/ui/Toast';
import { aiApi, type AnswerCacheView } from '@/lib/ai-api';

const view: AnswerCacheView = {
  controls: { enabled: true, learned: null, sharing: true },
  defaultLearned: 'shadow',
  stats: { companyEntries: 12, served: 0, compared: 8, agreement: 0.91 },
  shared: [{ id: 'a1', question: 'where do i set the payment terms', answer: 'Open Payment terms.', language: 'en', status: 'ACTIVE', seen: 3, hits: 5, downVotes: 1, createdAt: '2026-12-13T00:00:00Z' }],
};

function show() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <ToastProvider>
        <FreeAnswersCard days={30} />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe('Free answers card', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(aiApi, 'freeAnswerSummary').mockResolvedValue({ free: 40, paid: 60, freePercent: 40, estimatedSavedUsd: 0.12, answers: [] });
    vi.spyOn(aiApi, 'answerCache').mockResolvedValue(view);
  });

  it('shows the totals, the mode in use and each shared answer', async () => {
    show();
    expect(await screen.findByText('where do i set the payment terms')).toBeInTheDocument();
    expect(screen.getByText('40%')).toBeInTheDocument();
    expect(screen.getByText(/Measure only/)).toBeInTheDocument();
    expect(screen.getByText(/91% alike/)).toBeInTheDocument();
  });

  it('retires an answer with a reason', async () => {
    const retire = vi.spyOn(aiApi, 'retireAnswer').mockResolvedValue({ id: 'a1', status: 'RETIRED' });
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Retire' }));
    fireEvent.change(screen.getByLabelText(/reason/i), { target: { value: 'Wrong page named' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Retire' }).at(-1)!);
    await waitFor(() => expect(retire).toHaveBeenCalledWith('a1', expect.objectContaining({ reason: 'Wrong page named' })));
  });
});

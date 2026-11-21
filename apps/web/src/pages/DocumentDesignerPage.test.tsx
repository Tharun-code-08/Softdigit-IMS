import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DocumentDesignerPage } from './DocumentDesignerPage';
import { api } from '@/api/client';
vi.mock('@/api/client', () => ({ api: { get: vi.fn(), put: vi.fn(), post: vi.fn() } }));
vi.mock('@/components/shared/page-header', () => ({ PageHeader: ({ title, children }: { title: string; children?: React.ReactNode }) => <header><h1>{title}</h1>{children}</header> }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
const state = { draft: { header: '', terms: '', footer: '', density: 'comfortable' }, versions: [], active: null };
describe('Document designer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(api.get).mockImplementation(async (url) => ({ data: url === '/shops' ? [] : state }));
  });
  it('saves editor text as a draft without publishing it', async () => {
    vi.mocked(api.put).mockResolvedValue({ data: state });
    render(<DocumentDesignerPage />);
    fireEvent.change(await screen.findByLabelText('footer'), { target: { value: 'Thank you' } });
    fireEvent.click(screen.getByText('Save draft'));
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/document-designs/invoice/draft', { ...state.draft, footer: 'Thank you' }, { params: { shopId: undefined } }));
    expect(api.post).not.toHaveBeenCalled();
  });
  it('shows authorization errors without an editable template', async () => {
    vi.mocked(api.get).mockRejectedValue(new Error('Forbidden'));
    render(<DocumentDesignerPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent(/administrator access/);
    expect(screen.queryByText('Save draft')).not.toBeInTheDocument();
  });
});

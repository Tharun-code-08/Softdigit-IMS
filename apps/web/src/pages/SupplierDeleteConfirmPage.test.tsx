import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { SupplierDeleteConfirmPage } from './SupplierDeleteConfirmPage';
import { portalGet, portalPost } from '@/lib/portal-api';

vi.mock('@/lib/portal-api', () => ({ portalGet: vi.fn(), portalPost: vi.fn() }));

const PREVIEW_PATH = '/suppliers/confirm-deletion/preview';
const CONFIRM_PATH = '/suppliers/confirm-deletion';

const preview = {
  supplierName: 'Acme Traders',
  supplierCode: 'SUP-001',
  requestedByName: 'buyer@example.com',
  alreadyDeleted: false,
};

function setup(path = '/supplier-delete/confirm?token=delete-token-123') {
  // The emailed link puts the token in the real address bar too.
  window.history.replaceState(null, '', path);
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/supplier-delete/confirm" element={<SupplierDeleteConfirmPage />} />
      </Routes>
    </MemoryRouter>,
  );
  return userEvent.setup();
}

function confirmCalls() {
  return vi.mocked(portalPost).mock.calls.filter(([path]) => path === CONFIRM_PATH);
}

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(portalPost).mockImplementation(async (path: string) => {
    if (path === PREVIEW_PATH) return preview;
    if (path === CONFIRM_PATH) {
      return { success: true, alreadyDeleted: false, supplierName: 'Acme Traders', supplierCode: 'SUP-001', message: 'Supplier deleted successfully.' };
    }
    throw new Error(`unexpected ${path}`);
  });
});

describe('Supplier deletion confirmation page', () => {
  it('opening the link only previews: nothing is deleted until the button is clicked', async () => {
    const user = setup();

    expect(await screen.findByText('Acme Traders')).toBeInTheDocument();
    expect(screen.getByText('Requested by buyer@example.com')).toBeInTheDocument();
    expect(portalPost).toHaveBeenCalledWith(PREVIEW_PATH, { token: 'delete-token-123' });
    expect(confirmCalls()).toEqual([]);
    expect(portalGet).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Delete supplier' }));

    expect(await screen.findByText('Deleted successfully')).toBeInTheDocument();
    expect(screen.getByText('Supplier deleted successfully.')).toBeInTheDocument();
    expect(confirmCalls()).toEqual([[CONFIRM_PATH, { token: 'delete-token-123' }]]);
    expect(portalGet).not.toHaveBeenCalled();
  });

  it('removes the token from the address bar after reading it', async () => {
    setup('/supplier-delete/confirm?token=delete-token-123#top');
    await screen.findByText('Acme Traders');
    expect(window.location.search).toBe('');
    expect(window.location.href).not.toContain('delete-token-123');
    expect(window.location.pathname).toBe('/supplier-delete/confirm');
    expect(window.location.hash).toBe('#top');
  });

  it('an invalid or expired link shows the error and offers no delete button', async () => {
    vi.mocked(portalPost).mockRejectedValue(new Error('Confirmation link is invalid or expired'));
    setup();
    expect(await screen.findByRole('alert')).toHaveTextContent('Confirmation link is invalid or expired');
    expect(screen.queryByRole('button', { name: 'Delete supplier' })).not.toBeInTheDocument();
    expect(confirmCalls()).toEqual([]);
  });

  it('a link without a token asks for a new one and calls nothing', async () => {
    setup('/supplier-delete/confirm');
    expect(await screen.findByRole('alert')).toHaveTextContent('This confirmation link is incomplete');
    expect(portalPost).not.toHaveBeenCalled();
  });

  it('a supplier that is already deleted is reported without a delete button', async () => {
    vi.mocked(portalPost).mockResolvedValue({ ...preview, alreadyDeleted: true });
    setup();
    expect(await screen.findByText('Already deleted')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete supplier' })).not.toBeInTheDocument();
    expect(confirmCalls()).toEqual([]);
  });

  it('a failed deletion shows the error', async () => {
    const user = setup();
    await screen.findByText('Acme Traders');
    vi.mocked(portalPost).mockRejectedValueOnce(new Error('Supplier not found'));
    await user.click(screen.getByRole('button', { name: 'Delete supplier' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Supplier not found');
  });
});

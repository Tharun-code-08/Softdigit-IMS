import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiKey, ApiKeyList, CreatedApiKey } from '@/hooks/use-api-keys';
import { ApiKeysPage, expiryFor } from './ApiKeysPage';

// B6.2a: API keys: list, create (shown once), revoke.

const createMutate = vi.fn();
const revokeMutate = vi.fn();
const state: { list?: ApiKeyList } = {};

vi.mock('@/hooks/use-api-keys', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-api-keys')>()),
  useApiKeys: () => ({ data: state.list, isLoading: false, error: null }),
  useCreateApiKey: () => ({ mutate: createMutate, isPending: false }),
  useRevokeApiKey: () => ({ mutate: revokeMutate, isPending: false }),
}));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const key = (over: Partial<ApiKey>): ApiKey => ({
  id: 'k1',
  name: 'Catalogue sync',
  prefix: 'sdk_AbCdEf12',
  permissions: ['product:read'],
  createdAt: '2026-11-20T10:00:00Z',
  createdBy: { id: 'u1', name: 'Owner', email: 'o@x' },
  expiresAt: null,
  lastUsedAt: null,
  lastUsedIp: null,
  revokedAt: null,
  revokedBy: null,
  status: 'ACTIVE',
  ...over,
});

const page = () =>
  render(
    <MemoryRouter>
      <ApiKeysPage />
    </MemoryRouter>,
  );

describe('API keys page', () => {
  beforeEach(() => {
    createMutate.mockReset();
    revokeMutate.mockReset();
    state.list = {
      keys: [key({}), key({ id: 'k2', name: 'Old', prefix: 'sdk_Zz9Zz9Zz', status: 'REVOKED', revokedAt: '2026-11-21T10:00:00Z', revokedBy: { id: 'u1', name: 'Owner' } })],
      grantable: ['product:read', 'product:write', 'supplier:read'],
      denied: ['api:manage'],
      limit: 25,
      maxDays: 730,
    };
  });

  it('lists keys by prefix with status, never a key, and revokes only live ones', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    page();
    const table = screen.getByTestId('api-keys');
    expect(within(table).getByText('sdk_AbCdEf12…')).toBeInTheDocument();
    expect(within(table).getByText('Revoked')).toBeInTheDocument();
    expect(within(table).getByText('by Owner')).toBeInTheDocument();
    expect(within(table).getAllByRole('button', { name: /Revoke/ })).toHaveLength(1);
    fireEvent.click(within(table).getByRole('button', { name: 'Revoke Catalogue sync' }));
    expect(revokeMutate).toHaveBeenCalledWith('k1', expect.anything());
    expect(screen.getByText('(1 active of 25)')).toBeInTheDocument();
  });

  it('creates a key with chosen permissions and shows it once', () => {
    const created: CreatedApiKey = { ...key({ id: 'k3', name: 'Scanner' }), key: 'sdk_AbCdEf12_' + 'x'.repeat(43) };
    createMutate.mockImplementation((_input: unknown, opts: { onSuccess: (k: CreatedApiKey) => void }) => opts.onSuccess(created));
    page();
    fireEvent.click(screen.getByRole('button', { name: 'Create key' }));
    expect(screen.getAllByRole('button', { name: 'Create key' }).at(-1)).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Scanner' } });
    fireEvent.click(screen.getByLabelText('product:read'));
    fireEvent.click(screen.getAllByRole('button', { name: 'Create key' }).at(-1)!);
    expect(createMutate).toHaveBeenCalledWith(expect.objectContaining({ name: 'Scanner', permissions: ['product:read'], expiresAt: expect.any(String) }), expect.anything());
    expect(screen.getByTestId('new-api-key')).toHaveTextContent(created.key);
    expect(screen.getByText(/only time the key is shown/)).toBeInTheDocument();
  });

  it('works out expiry dates, and none for no expiry', () => {
    const now = new Date('2026-11-25T00:00:00Z');
    expect(expiryFor('30', now)).toBe('2026-12-25T00:00:00.000Z');
    expect(expiryFor('never', now)).toBeUndefined();
  });

  it('blocks creating at the limit', () => {
    state.list = { ...state.list!, limit: 1 };
    page();
    expect(screen.getByRole('button', { name: 'Create key' })).toBeDisabled();
  });
});

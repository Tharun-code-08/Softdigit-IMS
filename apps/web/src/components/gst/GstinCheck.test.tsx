import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { GstinCheck } from './GstinCheck';

const lookup = vi.fn();
const usable = vi.fn((_module: string) => true);
vi.mock('@/hooks/compliance/use-gst-portal', () => ({ useGstinLookup: () => ({ mutate: lookup, isPending: false }) }));
vi.mock('@/hooks/use-module-config', () => ({ useModuleUsable: () => usable }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const details = {
  gstin: '27AAPFU0939F1ZV',
  legalName: 'Kaveri Textiles & Co',
  tradeName: 'Kaveri Textiles',
  status: 'ACTIVE' as const,
  registrationType: 'Regular',
  constitution: 'Partnership',
  address: 'Om Sai Complex, 12 Main Road',
  city: 'Mumbai',
  stateCode: '27',
  pincode: '400001',
  registeredOn: '2019-04-01',
  cancelledOn: null,
  checkedAt: '2026-11-15T10:00:00.000Z',
  cached: false,
};

describe('GstinCheck', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    usable.mockReturnValue(true);
  });

  it('checks a GSTIN on the portal and offers its details for the form', () => {
    lookup.mockImplementation((_input, { onSuccess }) => onSuccess(details));
    const onUse = vi.fn();
    const { rerender } = render(<GstinCheck gstin="27aapfu0939f1z" onUse={onUse} />);
    expect(screen.getByRole('button', { name: 'Check on the GST portal' })).toBeDisabled();
    rerender(<GstinCheck gstin="27aapfu0939f1zv" onUse={onUse} />);
    fireEvent.click(screen.getByRole('button', { name: 'Check on the GST portal' }));
    expect(lookup).toHaveBeenCalledWith({ gstin: '27AAPFU0939F1ZV', refresh: false }, expect.anything());
    const result = screen.getByTestId('gstin-check-result');
    expect(result).toHaveTextContent('Kaveri Textiles & Co');
    expect(result).toHaveTextContent('Active');
    expect(result).toHaveTextContent('Trade name: Kaveri Textiles');
    expect(result).toHaveTextContent('Partnership · Regular');
    expect(result).toHaveTextContent('Om Sai Complex, 12 Main Road, Mumbai, Maharashtra, 400001');
    fireEvent.click(screen.getByRole('button', { name: 'Use these details' }));
    expect(onUse).toHaveBeenCalledWith(details);
  });

  it('says when a GSTIN is cancelled, and checks again past the last check', () => {
    lookup.mockImplementation((_input, { onSuccess }) => onSuccess({ ...details, status: 'CANCELLED', cancelledOn: '2024-03-31', cached: true }));
    render(<GstinCheck gstin="27AAPFU0939F1ZV" onUse={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Check on the GST portal' }));
    expect(screen.getByTestId('gstin-check-result')).toHaveTextContent('This GSTIN is not active');
    expect(screen.queryByRole('button', { name: 'Use these details' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    expect(lookup).toHaveBeenLastCalledWith({ gstin: '27AAPFU0939F1ZV', refresh: true }, expect.anything());
  });

  it('follows GST & TDS, not the books: hidden where the user cannot use Compliance', () => {
    usable.mockImplementation((module) => module !== 'compliance');
    const { container } = render(<GstinCheck gstin="27AAPFU0939F1ZV" />);
    expect(container).toBeEmptyDOMElement();
    expect(usable).toHaveBeenCalledWith('compliance');
  });
});

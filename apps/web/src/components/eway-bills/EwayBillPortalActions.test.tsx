import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { EwayBill } from '@/hooks/use-eway-bills';
import { EwayBillPortalActions } from './EwayBillPortalActions';

const mutates = { generate: vi.fn(), vehicle: vi.fn(), cancel: vi.fn() };
vi.mock('@/hooks/use-eway-bills', async () => {
  const actual = await vi.importActual<typeof import('@/hooks/use-eway-bills')>('@/hooks/use-eway-bills');
  return {
    EWB_CANCEL_REASONS: actual.EWB_CANCEL_REASONS,
    EWB_VEHICLE_REASONS: actual.EWB_VEHICLE_REASONS,
    canCancelOnPortal: actual.canCancelOnPortal,
    useGenerateEwayBillOnPortal: () => ({ mutate: mutates.generate, isPending: false }),
    useUpdateEwayBillVehicle: () => ({ mutate: mutates.vehicle, isPending: false }),
    useCancelEwayBillOnPortal: () => ({ mutate: mutates.cancel, isPending: false }),
  };
});
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const bill = (over: Partial<EwayBill> = {}): EwayBill => ({
  id: 'ewb-1',
  ewayBillNumber: 'DRFT-1',
  shopId: 's1',
  status: 'DRAFT',
  supplyType: 'OUTWARD',
  documentType: 'TAX_INVOICE',
  documentNumber: 'INV-00001',
  documentDate: '2026-11-15',
  fromGstin: '29AAACW1234K1Z5',
  fromName: 'Main Store',
  toName: 'Pune Mart',
  transportMode: 'ROAD',
  taxableValue: '20000',
  cgstValue: '0',
  sgstValue: '0',
  igstValue: '1000',
  cessValue: '0',
  totalValue: '21000',
  createdAt: '2026-11-15T10:00:00.000Z',
  provider: null,
  portal: { enabled: true, gstin: '29AAACW1234K1Z5', provider: 'MOCK', testOnly: true },
  ...over,
});
const recent = () => new Date(Date.now() - 60 * 60 * 1000).toISOString();

describe('EwayBillPortalActions', () => {
  beforeEach(() => vi.clearAllMocks());

  it('generates a draft on the GST portal when its GSTIN does so, marking test bills', () => {
    const onDone = vi.fn();
    render(<EwayBillPortalActions bill={bill()} onDone={onDone} />);
    expect(screen.getByTestId('ewb-portal-generate')).toHaveTextContent('The mock GST portal issues test e-way bills');
    fireEvent.click(screen.getByRole('button', { name: 'Generate on the GST portal' }));
    expect(mutates.generate).toHaveBeenCalledWith('ewb-1', expect.anything());
  });

  it('shows nothing for a draft whose GSTIN does not use the portal, or a bill recorded by hand', () => {
    const { container, rerender } = render(<EwayBillPortalActions bill={bill({ portal: { enabled: false, gstin: '29AAACW1234K1Z5', provider: null, testOnly: false } })} onDone={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<EwayBillPortalActions bill={bill({ status: 'GENERATED', ewayBillNumber: '331009876543', provider: null, generatedAt: recent() })} onDone={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('changes the vehicle and cancels a bill generated on the portal', () => {
    render(<EwayBillPortalActions bill={bill({ status: 'GENERATED', ewayBillNumber: '112345678901', provider: 'MOCK', generatedAt: recent() })} onDone={vi.fn()} />);
    expect(screen.getByTestId('ewb-portal-bill')).toHaveTextContent('A test e-way bill from the mock GST portal');
    const change = screen.getByRole('button', { name: 'Change vehicle on the GST portal' });
    expect(change).toBeDisabled();
    fireEvent.change(screen.getByLabelText('New vehicle number'), { target: { value: 'KA05MN4321' } });
    fireEvent.change(screen.getByLabelText('Where'), { target: { value: 'Hubballi' } });
    fireEvent.change(screen.getByLabelText('Why'), { target: { value: 'TRANSHIPMENT' } });
    fireEvent.change(screen.getByLabelText('Remark', { selector: '#ewb-vehicle-remark' }), { target: { value: 'Moved to a bigger truck' } });
    fireEvent.click(change);
    expect(mutates.vehicle).toHaveBeenCalledWith(
      { id: 'ewb-1', vehicleNumber: 'KA05MN4321', fromPlace: 'Hubballi', fromStateCode: '29', reason: 'TRANSHIPMENT', remark: 'Moved to a bigger truck' },
      expect.anything(),
    );

    const cancel = screen.getByRole('button', { name: 'Cancel on the GST portal' });
    expect(cancel).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'ORDER_CANCELLED' } });
    fireEvent.change(screen.getByLabelText('Remark', { selector: '#ewb-cancel-remark' }), { target: { value: 'Customer cancelled' } });
    fireEvent.click(cancel);
    expect(mutates.cancel).toHaveBeenCalledWith({ id: 'ewb-1', reason: 'ORDER_CANCELLED', remark: 'Customer cancelled' }, expect.anything());
  });

  it('says the portal no longer cancels a bill older than 24 hours', () => {
    render(<EwayBillPortalActions bill={bill({ status: 'GENERATED', ewayBillNumber: '112345678901', provider: 'NIC', generatedAt: new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString() })} onDone={vi.fn()} />);
    expect(screen.queryByRole('button', { name: 'Cancel on the GST portal' })).toBeNull();
    expect(screen.getByText('The GST portal cancels an e-way bill only within 24 hours of its generation.')).toBeInTheDocument();
    expect(screen.getByTestId('ewb-portal-bill')).not.toHaveTextContent('mock GST portal');
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { changeField } from '@/test/choose';
import { EinvoicingSection } from './EinvoicingSection';

const mutates = { updateRegistration: vi.fn(), save: vi.fn(), verify: vi.fn(), remove: vi.fn(), toggle: vi.fn(), toggleEwaybills: vi.fn(), generate: vi.fn(), cancel: vi.fn() };
const einvoicesFilter = vi.fn();
const recent = new Date(Date.now() - 60 * 60 * 1000).toISOString();
const state = {
  portal: {
    providers: [{ name: 'MOCK', label: 'Mock portal (test IRNs, not valid for GST)', testOnly: true }],
    registrations: [
      {
        id: 'r-ka',
        gstin: '29AAACW1234K1Z5',
        legalName: 'Welsolved Pvt Ltd',
        tradeName: null,
        registrationType: 'REGULAR',
        address: '12 MG Road',
        location: null,
        pincode: null,
        isActive: true,
        isDefault: true,
        gspProvider: null,
        gspUsername: null,
        gspVerifiedAt: null,
        einvoiceEnabled: false,
        ewaybillEnabled: false,
        providerTestOnly: false,
        missing: ['Add the city.', 'Add the PIN code.', 'Save the GST portal credentials and verify them.'],
        ewaybillMissing: ['Save the GST portal credentials and verify them.'],
        einvoices: { pending: 0, generated: 0, failed: 0, cancelled: 0 },
      },
      {
        id: 'r-mh',
        gstin: '27AAACW1234K1Z9',
        legalName: 'Welsolved Mumbai',
        tradeName: null,
        registrationType: 'REGULAR',
        address: '1 Marine Drive',
        location: 'Mumbai',
        pincode: '400002',
        isActive: true,
        isDefault: false,
        gspProvider: 'MOCK',
        gspUsername: 'welsolved_mh',
        gspVerifiedAt: recent,
        einvoiceEnabled: true,
        ewaybillEnabled: false,
        providerTestOnly: true,
        missing: [],
        ewaybillMissing: [],
        einvoices: { pending: 1, generated: 4, failed: 1, cancelled: 0 },
      },
    ],
  },
  einvoices: [
    {
      id: 'e-failed',
      documentType: 'INVOICE',
      documentId: 'inv-2',
      documentNumber: 'INV-0002',
      status: 'FAILED',
      provider: null,
      irn: null,
      ackNumber: null,
      ackDate: null,
      errorCode: 'INCOMPLETE',
      errorMessage: 'Residency Traders has no valid PIN code.',
      requests: 1,
      requestedAt: recent,
      generatedAt: null,
      cancelledAt: null,
      cancelReason: null,
      cancelRemark: null,
      registration: { gstin: '27AAACW1234K1Z9' },
    },
    {
      id: 'e-live',
      documentType: 'CREDIT_NOTE',
      documentId: 'cn-1',
      documentNumber: 'CN-0001',
      status: 'GENERATED',
      provider: 'MOCK',
      irn: 'a'.repeat(64),
      ackNumber: '112345678901234',
      ackDate: recent,
      errorCode: null,
      errorMessage: null,
      requests: 1,
      requestedAt: recent,
      generatedAt: recent,
      cancelledAt: null,
      cancelReason: null,
      cancelRemark: null,
      registration: { gstin: '27AAACW1234K1Z9' },
    },
  ],
};

vi.mock('@/hooks/compliance/use-gst-portal', async () => {
  const actual = await vi.importActual<typeof import('@/hooks/compliance/use-gst-portal')>('@/hooks/compliance/use-gst-portal');
  return {
    IRN_CANCEL_REASONS: actual.IRN_CANCEL_REASONS,
    canCancelIrn: actual.canCancelIrn,
    useGstPortal: () => ({ data: state.portal, isLoading: false }),
    useEinvoices: (filter: unknown) => {
      einvoicesFilter(filter);
      return { data: state.einvoices, isLoading: false };
    },
    useSaveGspCredentials: () => ({ mutate: mutates.save, isPending: false }),
    useVerifyGspCredentials: () => ({ mutate: mutates.verify, isPending: false }),
    useRemoveGspCredentials: () => ({ mutate: mutates.remove, isPending: false }),
    useSetEinvoicing: () => ({ mutate: mutates.toggle, isPending: false }),
    useSetEwaybills: () => ({ mutate: mutates.toggleEwaybills, isPending: false }),
    useGenerateEinvoice: () => ({ mutate: mutates.generate, isPending: false }),
    useCancelEinvoice: () => ({ mutate: mutates.cancel, isPending: false }),
  };
});
vi.mock('@/hooks/compliance/use-gst', () => ({ useUpdateRegistration: () => ({ mutate: mutates.updateRegistration, isPending: false }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

describe('EinvoicingSection', () => {
  beforeEach(() => vi.clearAllMocks());

  it('saves the legal name with the seller details', () => {
    render(<EinvoicingSection canEdit />);
    const card = screen.getByTestId('portal-29AAACW1234K1Z5');
    const legalName = within(card).getByLabelText('Legal name of 29AAACW1234K1Z5');
    expect(legalName).toHaveValue('Welsolved Pvt Ltd');
    changeField(legalName, { target: { value: 'Welsolved Private Limited' } });
    fireEvent.click(within(card).getByRole('button', { name: 'Save details' }));
    expect(mutates.updateRegistration).toHaveBeenCalledWith(expect.objectContaining({ id: 'r-ka', legalName: 'Welsolved Private Limited' }), expect.anything());
  });

  it('says what a GSTIN lacks, saves its city and PIN code, and verifies credentials before e-invoicing can go on', () => {
    render(<EinvoicingSection canEdit />);
    const card = screen.getByTestId('portal-29AAACW1234K1Z5');
    expect(within(card).getByTestId('portal-missing-29AAACW1234K1Z5')).toHaveTextContent('Add the city.');
    expect(within(card).getByText('No GST portal credentials saved.')).toBeInTheDocument();
    expect(within(card).getByLabelText('E-invoicing for 29AAACW1234K1Z5')).toBeDisabled();
    expect(within(card).getByLabelText('E-way bills for 29AAACW1234K1Z5')).toBeDisabled();

    changeField(within(card).getByLabelText('City of 29AAACW1234K1Z5'), { target: { value: 'Bengaluru' } });
    changeField(within(card).getByLabelText('PIN code of 29AAACW1234K1Z5'), { target: { value: '56-0001' } });
    fireEvent.click(within(card).getByRole('button', { name: 'Save details' }));
    expect(mutates.updateRegistration).toHaveBeenCalledWith({ id: 'r-ka', address: '12 MG Road', location: 'Bengaluru', pincode: '560001' }, expect.anything());

    const saveCredentials = within(card).getByRole('button', { name: 'Save and verify' });
    expect(saveCredentials).toBeDisabled();
    changeField(within(card).getByLabelText('GST portal user name for 29AAACW1234K1Z5'), { target: { value: ' welsolved_api ' } });
    changeField(within(card).getByLabelText('GST portal password for 29AAACW1234K1Z5'), { target: { value: 'test-pass' } });
    fireEvent.click(saveCredentials);
    expect(mutates.save).toHaveBeenCalledWith({ registrationId: 'r-ka', provider: 'MOCK', username: 'welsolved_api', password: 'test-pass' }, expect.anything());
  });

  it('shows a verified GSTIN with e-invoicing on, and verifies again, removes, or switches it off', async () => {
    render(<EinvoicingSection canEdit />);
    const card = screen.getByTestId('portal-27AAACW1234K1Z9');
    expect(card).toHaveTextContent('E-invoicing on');
    expect(card).toHaveTextContent('Test IRNs only');
    expect(within(card).getByTestId('portal-counts-27AAACW1234K1Z9')).toHaveTextContent('4 generated · 1 pending · 1 failed · 0 cancelled');
    expect(card).toHaveTextContent('welsolved_mh');
    fireEvent.click(within(card).getByRole('button', { name: 'Verify again' }));
    expect(mutates.verify).toHaveBeenCalledWith('r-mh', expect.anything());
    fireEvent.click(within(card).getByRole('button', { name: 'Remove' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Remove credentials' }));
    await waitFor(() => expect(mutates.remove).toHaveBeenCalledWith('r-mh', expect.anything()));
    const toggle = within(card).getByLabelText('E-invoicing for 27AAACW1234K1Z9');
    expect(toggle).toBeChecked();
    fireEvent.click(toggle);
    expect(mutates.toggle).toHaveBeenCalledWith({ registrationId: 'r-mh', enabled: false }, expect.anything());
    const ewaybills = within(card).getByLabelText('E-way bills for 27AAACW1234K1Z9');
    expect(ewaybills).not.toBeChecked();
    expect(ewaybills).toBeEnabled();
    fireEvent.click(ewaybills);
    expect(mutates.toggleEwaybills).toHaveBeenCalledWith({ registrationId: 'r-mh', enabled: true }, expect.anything());
  });

  it('lists e-invoices: retries a failed one and cancels a live IRN with a reason', () => {
    render(<EinvoicingSection canEdit />);
    const table = screen.getByTestId('einvoices');
    expect(table).toHaveTextContent('Residency Traders has no valid PIN code.');
    fireEvent.click(within(table).getByRole('button', { name: 'Retry' }));
    expect(mutates.generate).toHaveBeenCalledWith({ documentType: 'INVOICE', documentId: 'inv-2' }, expect.anything());

    fireEvent.click(within(table).getByRole('button', { name: 'Cancel IRN' }));
    changeField(within(table).getByLabelText('Reason for cancelling'), { target: { value: 'DUPLICATE' } });
    const confirm = within(table).getByRole('button', { name: 'Cancel IRN' });
    expect(confirm).toBeDisabled();
    changeField(within(table).getByLabelText('Remark'), { target: { value: 'Raised twice' } });
    fireEvent.click(confirm);
    expect(mutates.cancel).toHaveBeenCalledWith({ id: 'e-live', reason: 'DUPLICATE', remark: 'Raised twice' }, expect.anything());

    changeField(screen.getByLabelText('E-invoice status'), { target: { value: 'FAILED' } });
    expect(einvoicesFilter).toHaveBeenLastCalledWith({ status: 'FAILED' });
  });

  it('is read-only without compliance:write', () => {
    render(<EinvoicingSection canEdit={false} />);
    expect(screen.queryByRole('button', { name: 'Save and verify' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(screen.queryByLabelText('E-invoicing for 27AAACW1234K1Z9')).toBeNull();
    expect(screen.getByLabelText('City of 29AAACW1234K1Z5')).toBeDisabled();
  });
});

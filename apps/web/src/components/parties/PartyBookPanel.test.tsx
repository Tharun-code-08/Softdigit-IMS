import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { PartyBookPanel } from './PartyBookPanel';

const state = { canEdit: true };
const saveAddress = vi.fn();
const saveContact = vi.fn();
vi.mock('@/hooks/use-party-book', () => ({
  usePartyAddresses: () => ({
    data: {
      main: { line1: '12 MG Road', city: 'Bengaluru', state: 'Karnataka', postalCode: '560001', country: null, gstin: '29AAGCB7383J1Z4', phone: null },
      addresses: [
        { id: 'a1', label: 'Warehouse', isBilling: false, isShipping: true, isDefaultShipping: true, line1: 'Plot 4, MIDC', line2: null, city: 'Pune', state: 'Maharashtra', postalCode: null, country: null, gstin: '27AAPFU0939F1ZV', phone: null, isActive: true },
      ],
    },
  }),
  usePartyContacts: () => ({ data: [{ id: 'c1', name: 'Priya Nair', designation: 'Purchase manager', email: 'priya@example.com', phone: null, isPrimary: true, isActive: true }] }),
  useSaveAddress: () => ({ mutate: saveAddress, isPending: false }),
  useDeleteAddress: () => ({ mutate: vi.fn(), isPending: false }),
  useSaveContact: () => ({ mutate: saveContact, isPending: false }),
  useDeleteContact: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u-1' } }) }));
vi.mock('@/lib/permissions', () => ({ hasPermission: () => state.canEdit }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

describe('PartyBookPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.canEdit = true;
  });

  it('shows the main billing address first, then the others with what they are for and their GSTIN', () => {
    render(<PartyBookPanel kind="customer" partyId="cust-1" />);
    expect(screen.getByTestId('party-address-main')).toHaveTextContent('12 MG Road, Bengaluru, Karnataka, 560001');
    expect(screen.getByTestId('party-address-main')).toHaveTextContent('GSTIN 29AAGCB7383J1Z4');
    expect(screen.getByTestId('party-address-a1')).toHaveTextContent('Default shipping');
    expect(screen.getByTestId('party-address-a1')).toHaveTextContent('GSTIN 27AAPFU0939F1ZV');
    expect(screen.getByTestId('party-contact-c1')).toHaveTextContent('Primary');
  });

  it('adds a billing-and-shipping address, and needs a name and an address first', () => {
    render(<PartyBookPanel kind="supplier" partyId="sup-1" />);
    fireEvent.click(screen.getByRole('button', { name: 'Add address' }));
    const form = screen.getByTestId('party-address-form');
    const save = within(form).getByRole('button', { name: 'Save address' });
    expect(save).toBeDisabled();
    fireEvent.change(within(form).getByLabelText('Address name'), { target: { value: 'Factory' } });
    fireEvent.change(within(form).getByLabelText('Address line'), { target: { value: 'GIDC Phase 2' } });
    fireEvent.change(within(form).getByLabelText('Address state'), { target: { value: 'Gujarat' } });
    fireEvent.click(within(form).getByLabelText('Billing'));
    fireEvent.click(save);
    expect(saveAddress).toHaveBeenCalledWith(
      { label: 'Factory', line1: 'GIDC Phase 2', city: null, state: 'Gujarat', postalCode: null, gstin: null, isBilling: true, isShipping: true, isDefaultShipping: false },
      expect.anything(),
    );
  });

  it('edits a contact, and is read-only without the write permission', () => {
    const { unmount } = render(<PartyBookPanel kind="customer" partyId="cust-1" />);
    fireEvent.click(within(screen.getByTestId('party-contact-c1')).getByRole('button', { name: 'Edit' }));
    fireEvent.change(within(screen.getByTestId('party-contact-form')).getByLabelText('Contact phone'), { target: { value: '98450 00000' } });
    fireEvent.click(within(screen.getByTestId('party-contact-form')).getByRole('button', { name: 'Save contact' }));
    expect(saveContact).toHaveBeenCalledWith(expect.objectContaining({ id: 'c1', name: 'Priya Nair', phone: '98450 00000', isPrimary: true }), expect.anything());
    unmount();
    state.canEdit = false;
    render(<PartyBookPanel kind="customer" partyId="cust-1" />);
    expect(screen.queryByRole('button', { name: 'Add address' })).toBeNull();
    expect(within(screen.getByTestId('party-contact-c1')).queryByRole('button', { name: 'Edit' })).toBeNull();
  });
});

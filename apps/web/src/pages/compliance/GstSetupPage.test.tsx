import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { toast } from 'sonner';
import { GstSetupPage } from './GstSetupPage';

const mutates = {
  seed: vi.fn(),
  registration: vi.fn(),
  updateRegistration: vi.fn(),
  shop: vi.fn(),
  rate: vi.fn(),
  hsn: vi.fn(),
  updateHsn: vi.fn(),
  deleteHsn: vi.fn(),
  importHsn: vi.fn(),
  rule: vi.fn(),
  deleteRule: vi.fn(),
  preview: vi.fn(),
  lut: vi.fn(),
  deleteLut: vi.fn(),
};
// Letters of undertaking (slice 9.3): one used by invoices, one not.
const luts = [
  { id: 'lut-1', gstin: '29AAACW1234K1Z5', financialYear: '2025-26', referenceNumber: 'AD290425000111X', validFrom: '2025-04-01', validTo: '2026-03-31', invoices: 4 },
  { id: 'lut-2', gstin: '33AAACW1234K1Z1', financialYear: '2025-26', referenceNumber: 'AD330425000222X', validFrom: '2025-04-01', validTo: '2026-03-31', invoices: 0 },
];
const overview: Record<string, unknown> & { booksSetUp?: boolean } = {
  registrations: [
    { id: 'r-ka', gstin: '29AAACW1234K1Z5', stateCode: '29', legalName: 'Welsolved Pvt Ltd', tradeName: null, registrationType: 'REGULAR', isDefault: true, isActive: true, shops: [{ id: 's1', name: 'Main Store' }] },
    { id: 'r-tn', gstin: '33AAACW1234K1Z1', stateCode: '33', legalName: null, tradeName: null, registrationType: 'REGULAR', isDefault: false, isActive: true, shops: [] },
  ],
  shops: [
    { id: 's1', shopName: 'Main Store', taxId: '29AAACW1234K1Z5', gstRegistrationId: 'r-ka' },
    { id: 's2', shopName: 'Chennai', taxId: null, gstRegistrationId: null },
  ],
  itemTaxTemplates: [
    { id: 't3', name: 'GST 3%', gstRate: '3', cessRate: '0', cessPerUnit: '0', isActive: true, hsnCodes: 1 },
    { id: 't28', name: 'GST 28% + cess', gstRate: '28', cessRate: '12', cessPerUnit: '100', isActive: true, hsnCodes: 0 },
  ],
  hsnCodes: [{ id: 'h1', code: '7113', description: 'Jewellery', isService: false, itemTaxTemplateId: 't3', itemTaxTemplateName: 'GST 3%' }],
  categories: [{ id: 'c1', name: 'In-State', description: null }],
  templates: [
    { id: 'out-in', name: 'Output GST In-State', kind: 'SALES', categoryName: 'In-State', isActive: true, components: [{ component: 'CGST', accountId: 'a1', accountName: '2131 Output Tax CGST' }] },
    { id: 'in-in', name: 'Input GST In-State', kind: 'PURCHASE', categoryName: 'In-State', isActive: true, components: [{ component: 'CGST', accountId: 'a2', accountName: '1171 Input Tax CGST' }] },
  ],
  rules: [{ id: 'rule1', kind: 'SALES', priority: 10, supply: 'INTRA_STATE', partyRegistered: 'ANY', partyStateCode: null, registrationGstin: null, templateName: 'Output GST In-State', categoryName: 'In-State', isActive: true }],
};
vi.mock('@/hooks/compliance/use-gst', () => ({
  ALLOWED_GST_RATES: [0, 0.25, 3, 5, 12, 18, 28, 40],
  useGstOverview: () => ({ data: overview, isLoading: false }),
  useSeedGstDefaults: () => ({ mutate: mutates.seed, isPending: false }),
  useCreateRegistration: () => ({ mutate: mutates.registration, isPending: false }),
  useUpdateRegistration: () => ({ mutate: mutates.updateRegistration, isPending: false }),
  useSetShopRegistration: () => ({ mutate: mutates.shop, isPending: false }),
  useCreateItemTaxTemplate: () => ({ mutate: mutates.rate, isPending: false }),
  useCreateHsn: () => ({ mutate: mutates.hsn, isPending: false }),
  useUpdateHsn: () => ({ mutate: mutates.updateHsn, isPending: false }),
  useDeleteHsn: () => ({ mutate: mutates.deleteHsn, isPending: false }),
  useImportHsn: () => ({ mutate: mutates.importHsn, isPending: false }),
  useCreateRule: () => ({ mutate: mutates.rule, isPending: false }),
  useDeleteRule: () => ({ mutate: mutates.deleteRule, isPending: false }),
  useTaxPreview: () => ({ mutate: mutates.preview, isPending: false }),
  useGstLuts: () => ({ data: luts }),
  useCreateGstLut: () => ({ mutate: mutates.lut, isPending: false }),
  useDeleteGstLut: () => ({ mutate: mutates.deleteLut, isPending: false }),
}));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
// The e-invoicing section has its own tests (EinvoicingSection.test.tsx).
vi.mock('./EinvoicingSection', () => ({ EinvoicingSection: () => null }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u-1' } }) }));
vi.mock('@/lib/permissions', () => ({ hasPermission: () => true }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const renderPage = () =>
  render(
    <MemoryRouter>
      <GstSetupPage />
    </MemoryRouter>,
  );

describe('GstSetupPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete overview.booksSetUp;
  });

  it('without the books: leaves out the templates and rules, and says where they come from', () => {
    overview.booksSetUp = false;
    renderPage();
    // Everything that needs no ledger account stays.
    expect(screen.getByTestId('gst-registrations')).toBeInTheDocument();
    expect(screen.getByTestId('gst-rates')).toBeInTheDocument();
    expect(screen.getByTestId('gst-hsn')).toBeInTheDocument();
    expect(screen.queryByTestId('gst-templates')).toBeNull();
    expect(screen.queryByTestId('add-rule')).toBeNull();
    expect(screen.getByTestId('gst-no-books')).toHaveTextContent('added when the books are set up in Accounting');

    // The defaults say what was left for the books set-up.
    mutates.seed.mockImplementation((_input, { onSuccess }) => onSuccess({ registrations: 1, rates: 7, templates: 0, rules: 0, booksSetUp: false }));
    fireEvent.click(screen.getByRole('button', { name: 'Add missing defaults' }));
    expect(toast.success).toHaveBeenCalledWith('GST defaults: 7 rates, 1 registrations added. Tax templates and rules come with the books set-up.');

    // "Try it" works out the tax without calling the missing rule a fault.
    mutates.preview.mockImplementation((_input, { onSuccess }) =>
      onSuccess({ supply: 'INTRA_STATE', ownStateCode: '29', partyStateCode: null, template: null, missingComponents: ['CGST', 'SGST'], lines: [{ hsnCode: '7113', rateSource: 'HSN', rateName: 'GST 3%', gstRate: '3', taxable: '1000.00', cgst: '15.00', sgst: '15.00', igst: '0.00', cess: '0.00', lineValue: '1030.00' }] }),
    );
    const form = screen.getByTestId('gst-preview-form');
    fireEvent.change(within(form).getByLabelText('Preview price'), { target: { value: '1000' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Work out the tax' }));
    const result = screen.getByTestId('gst-preview-result');
    expect(result).toHaveTextContent('CGST 15.00 · SGST 15.00');
    expect(result).not.toHaveTextContent('no rule matches');
    expect(result).not.toHaveTextContent('has no account');
  });

  it('with the books: shows the templates and rules, and reports them in the defaults', () => {
    overview.booksSetUp = true;
    renderPage();
    expect(screen.getByTestId('gst-templates')).toHaveTextContent('Output GST In-State');
    expect(screen.queryByTestId('gst-no-books')).toBeNull();
    mutates.seed.mockImplementation((_input, { onSuccess }) => onSuccess({ registrations: 0, rates: 7, templates: 4, rules: 4, booksSetUp: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Add missing defaults' }));
    expect(toast.success).toHaveBeenCalledWith('GST defaults: 7 rates, 4 templates, 4 rules, 0 registrations added');
  });

  it('adds a GSTIN, links a shop to one, and makes another the default', () => {
    renderPage();
    expect(screen.getByTestId('gst-registrations')).toHaveTextContent('Main Store');
    const form = screen.getByTestId('add-registration');
    const add = within(form).getByRole('button', { name: 'Add GSTIN' });
    fireEvent.change(within(form).getByLabelText('New GSTIN'), { target: { value: '27aaacw1234k1z9' } });
    fireEvent.change(within(form).getByLabelText('Legal name'), { target: { value: 'Welsolved Mumbai' } });
    fireEvent.click(add);
    expect(mutates.registration).toHaveBeenCalledWith({ gstin: '27AAACW1234K1Z9', legalName: 'Welsolved Mumbai', registrationType: 'REGULAR' }, expect.anything());
    fireEvent.change(screen.getByLabelText('GSTIN for Chennai'), { target: { value: 'r-tn' } });
    expect(mutates.shop).toHaveBeenCalledWith({ shopId: 's2', gstRegistrationId: 'r-tn' }, expect.anything());
    fireEvent.click(within(screen.getByTestId('gst-registrations')).getByRole('button', { name: 'Make default' }));
    expect(mutates.updateRegistration).toHaveBeenCalledWith({ id: 'r-tn', isDefault: true }, expect.anything());
  });

  it('adds a rate with cess, an HSN code at a rate, and imports codes from products', () => {
    renderPage();
    expect(screen.getByTestId('gst-rates')).toHaveTextContent('GST 28% + cess');
    const rate = screen.getByTestId('add-rate');
    fireEvent.change(within(rate).getByLabelText('Rate name'), { target: { value: 'GST 28% + 15% cess' } });
    fireEvent.change(within(rate).getByLabelText('GST rate'), { target: { value: '28' } });
    fireEvent.change(within(rate).getByLabelText('Cess rate'), { target: { value: '15' } });
    fireEvent.click(within(rate).getByRole('button', { name: 'Add rate' }));
    expect(mutates.rate).toHaveBeenCalledWith({ name: 'GST 28% + 15% cess', gstRate: 28, cessRate: 15, cessPerUnit: undefined }, expect.anything());

    const hsn = screen.getByTestId('add-hsn');
    fireEvent.change(within(hsn).getByLabelText('New HSN code'), { target: { value: '8703a' } });
    fireEvent.change(within(hsn).getByLabelText('HSN rate'), { target: { value: 't28' } });
    fireEvent.click(within(hsn).getByRole('button', { name: 'Add code' }));
    expect(mutates.hsn).toHaveBeenCalledWith({ code: '8703', description: undefined, itemTaxTemplateId: 't28' }, expect.anything());
    fireEvent.change(screen.getByLabelText('Rate for 7113'), { target: { value: '' } });
    expect(mutates.updateHsn).toHaveBeenCalledWith({ id: 'h1', itemTaxTemplateId: null }, expect.anything());
    fireEvent.click(screen.getByRole('button', { name: 'Add codes from products' }));
    expect(mutates.importHsn).toHaveBeenCalled();
  });

  it('adds a rule with only templates of its kind, and previews the tax', () => {
    renderPage();
    const form = screen.getByTestId('add-rule');
    const template = within(form).getByLabelText('Rule template');
    expect(within(template).queryByText('Input GST In-State')).toBeNull();
    fireEvent.change(within(form).getByLabelText('Rule party'), { target: { value: 'UNREGISTERED' } });
    fireEvent.change(template, { target: { value: 'out-in' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Add rule' }));
    expect(mutates.rule).toHaveBeenCalledWith(
      { kind: 'SALES', priority: 5, supply: 'ANY', partyRegistered: 'UNREGISTERED', partyStateCode: null, taxTemplateId: 'out-in' },
      expect.anything(),
    );

    const preview = screen.getByTestId('gst-preview-form');
    fireEvent.change(within(preview).getByLabelText('Preview party state'), { target: { value: '33' } });
    fireEvent.change(within(preview).getByLabelText('Preview HSN'), { target: { value: '7113' } });
    fireEvent.change(within(preview).getByLabelText('Preview price'), { target: { value: '100000' } });
    fireEvent.click(within(preview).getByRole('button', { name: 'Work out the tax' }));
    expect(mutates.preview).toHaveBeenCalledWith(
      { kind: 'SALES', shopId: 's1', partyGstin: undefined, partyStateCode: '33', lines: [{ hsnCode: '7113', quantity: 1, unitPrice: 100000 }] },
      expect.anything(),
    );
  });

  it("lists letters of undertaking, removes only an unused one, and records a GSTIN's LUT for a year", async () => {
    renderPage();
    const table = screen.getByTestId('gst-luts');
    const used = within(table).getByText('AD290425000111X').closest('tr')!;
    const unused = within(table).getByText('AD330425000222X').closest('tr')!;
    expect(within(used).queryByRole('button', { name: 'Remove' })).toBeNull();
    expect(used).toHaveTextContent('1 Apr 2025 to 31 Mar 2026');
    fireEvent.click(within(unused).getByRole('button', { name: 'Remove' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Remove LUT' }));
    await waitFor(() => expect(mutates.deleteLut).toHaveBeenCalledWith('lut-2', expect.anything()));

    fireEvent.change(screen.getByLabelText('LUT GSTIN'), { target: { value: '33AAACW1234K1Z1' } });
    fireEvent.change(screen.getByLabelText('LUT financial year'), { target: { value: '2026-27' } });
    fireEvent.change(screen.getByLabelText('LUT ARN'), { target: { value: 'ad330426000333x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record LUT' }));
    expect(mutates.lut).toHaveBeenCalledWith({ gstin: '33AAACW1234K1Z1', financialYear: '2026-27', referenceNumber: 'AD330426000333X' }, expect.anything());
  });
});

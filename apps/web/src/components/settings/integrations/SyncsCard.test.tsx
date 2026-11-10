import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { integrationsApi, type Connection, type ZohoTax } from '@/api/integrations';
import { suggestTaxMap, SyncsCard, taxRates } from './SyncsCard';

vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('@/hooks/use-shops', () => ({ useShops: () => ({ data: [{ id: 's1', shopName: 'Main store' }] }) }));
// A native select for each Select, labelled as its trigger is: the test drives the form, not the popover.
vi.mock('@/components/ui/select', async () => {
  const React = await import('react');
  type Props = { children?: React.ReactNode };
  const SelectTrigger = (_: Props & { id?: string; 'aria-label'?: string }) => null;
  const SelectValue = () => null;
  const SelectContent = ({ children }: Props) => <>{children}</>;
  const SelectItem = ({ value, children }: Props & { value: string }) => <option value={value}>{children}</option>;
  const Select = ({ value, onValueChange, children }: Props & { value?: string; onValueChange?: (v: string) => void }) => {
    const trigger = React.Children.toArray(children).find(
      (c): c is React.ReactElement<{ id?: string; 'aria-label'?: string }> => React.isValidElement(c) && c.type === SelectTrigger,
    );
    return (
      <select id={trigger?.props.id} aria-label={trigger?.props['aria-label']} value={value ?? ''} onChange={(e) => onValueChange?.(e.target.value)}>
        <option value="" disabled>
          —
        </option>
        {children}
      </select>
    );
  };
  return { Select, SelectTrigger, SelectValue, SelectContent, SelectItem };
});

const TAXES: ZohoTax[] = [
  { taxId: '9001', name: 'GST18', percentage: 18, type: 'tax_group', specificType: null },
  { taxId: '9002', name: 'IGST18', percentage: 18, type: 'tax', specificType: 'igst' },
  { taxId: '9003', name: 'CGST9', percentage: 9, type: 'tax', specificType: 'cgst' },
  { taxId: '9004', name: 'SGST9', percentage: 9, type: 'tax', specificType: 'sgst' },
  { taxId: '9005', name: 'GST5', percentage: 5, type: 'tax_group', specificType: null },
  { taxId: '9006', name: 'IGST5', percentage: 5, type: 'tax', specificType: 'igst' },
  { taxId: '9007', name: 'GST3', percentage: 3, type: 'tax_group', specificType: null },
];

vi.mock('@/api/integrations', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/integrations')>();
  return {
    ...actual,
    integrationsApi: {
      syncs: vi.fn(async () => []),
      zohoTaxes: vi.fn(async () => TAXES),
      createSync: vi.fn(async () => ({})),
      locations: vi.fn(async () => []),
    },
  };
});

const books: Connection = {
  id: 'c1',
  name: 'books',
  kind: 'ZOHO_BOOKS',
  baseUrl: 'https://www.zohoapis.in/books/v3',
  testPath: null,
  headers: {},
  auth: { type: 'zoho_oauth', organizationId: '60012345', clientId: '1000.CID', clientSecret: '{{secret:ZOHO_SECRET}}', refreshToken: '{{secret:ZOHO_REFRESH}}' },
  lastTestedAt: null,
  lastTestOk: null,
  lastTestDetail: null,
  lastRun: null,
};

describe("a Zoho Books invoice sync's tax map", () => {
  beforeEach(() => vi.clearAllMocks());

  it("offers GST's rates and the organization's own, and suggests the one group and the one IGST tax at each", () => {
    expect(taxRates(TAXES)).toEqual([0, 3, 5, 12, 18, 28, 40]);
    expect(suggestTaxMap(TAXES)).toEqual({ 'intra:3': '9007', 'intra:5': '9005', 'inter:5': '9006', 'intra:18': '9001', 'inter:18': '9002' });
    // Two groups at one rate: a person picks.
    expect(suggestTaxMap([...TAXES, { taxId: '9100', name: 'GST18 (old)', percentage: 18, type: 'tax_group', specificType: null }])).not.toHaveProperty('intra:18');
  });

  it("starts from the organization's taxes, takes a person's changes, and sends the map with the sync", async () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <SyncsCard canChange connections={[books]} />
      </QueryClientProvider>,
    );
    await userEvent.click(screen.getByRole('button', { name: /Add sync/ }));
    const dialog = screen.getByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText('Name'), 'books-invoices');
    await userEvent.selectOptions(within(dialog).getByLabelText('Connection'), 'books');
    expect(within(dialog).getByLabelText('Sends')).toHaveValue('invoice');

    const intra18 = await within(dialog).findByLabelText('18% within the state');
    expect(integrationsApi.zohoTaxes).toHaveBeenCalledWith('books');
    expect(intra18).toHaveValue('9001');
    expect(within(dialog).getByLabelText('18% to another state')).toHaveValue('9002');
    // A CGST or SGST part is never offered on its own.
    expect(within(intra18).queryByText(/CGST9/)).toBeNull();
    expect(within(dialog).getByLabelText('12% within the state')).toHaveValue('not-set');

    await userEvent.selectOptions(within(dialog).getByLabelText('3% within the state'), 'not-set');
    await userEvent.selectOptions(within(dialog).getByLabelText('0% to another state'), '9006');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Add sync' }));
    await waitFor(() =>
      expect(integrationsApi.createSync).toHaveBeenCalledWith('books-invoices', {
        connection: 'books',
        entity: 'invoice',
        intervalMinutes: 15,
        startFrom: 'now',
        options: { taxes: { 'intra:5': '9005', 'inter:5': '9006', 'intra:18': '9001', 'inter:18': '9002', 'inter:0': '9006' } },
      }),
    );
  });
});

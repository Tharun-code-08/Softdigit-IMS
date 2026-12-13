import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render as rtlRender, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { changeField } from '@/test/choose';
import type { IncomeTaxDepreciation } from '@/hooks/accounting/use-assets';
import { IncomeTaxDepreciationPage } from './IncomeTaxDepreciationPage';

const render = () =>
  rtlRender(
    <MemoryRouter>
      <IncomeTaxDepreciationPage />
    </MemoryRouter>,
  );

const asked: (string | undefined)[] = [];
const download = vi.fn();
let report: IncomeTaxDepreciation;

vi.mock('@/hooks/accounting/use-accounting-status', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/accounting/use-accounting-status')>()),
  useFiscalYears: () => ({
    data: [
      { id: 'fy-2', label: '2027-28', startDate: '2027-04-01', endDate: '2028-03-31', isClosed: false, periods: [] },
      { id: 'fy-1', label: '2026-27', startDate: '2026-04-01', endDate: '2027-03-31', isClosed: false, periods: [] },
    ],
  }),
}));
vi.mock('@/hooks/accounting/use-assets', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/accounting/use-assets')>()),
  useIncomeTaxDepreciation: (fiscalYearId?: string) => {
    asked.push(fiscalYearId);
    return { data: report, isLoading: false, isError: false, error: null };
  },
  downloadIncomeTaxDepreciationCsv: (...args: unknown[]) => download(...args),
}));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/hooks/use-module-config', () => ({ useCustomModuleLabel: () => () => null }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

describe('IncomeTaxDepreciationPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    asked.length = 0;
    report = {
      year: { label: '2026-27', startDate: '2026-04-01', endDate: '2027-03-31' },
      firstYear: '2026-27',
      blocks: [
        { category: { id: 'c-1', name: 'Computers' }, rate: '40.00', assets: 2, opening: '0.00', additionsFull: '0.00', additionsHalf: '160000.00', proceeds: '65000.00', depreciation: '19000.00', closing: '76000.00', capitalGain: '0.00', capitalLoss: '0.00' },
        { category: { id: 'c-2', name: 'Vehicles' }, rate: '15.00', assets: 1, opening: '450000.00', additionsFull: '0.00', additionsHalf: '0.00', proceeds: '500000.00', depreciation: '0.00', closing: '0.00', capitalGain: '50000.00', capitalLoss: '0.00' },
      ],
      totals: { opening: '450000.00', additionsFull: '0.00', additionsHalf: '160000.00', proceeds: '565000.00', depreciation: '19000.00', closing: '76000.00' },
      withoutRate: [{ id: 'c-3', name: 'Signage', assets: 1 }],
    };
  });

  it('shows each block written down at its rate, what was left out, and a capital gain', () => {
    render();
    // The year the report came back for is the one selected.
    expect(screen.getByLabelText('Fiscal year')).toHaveAttribute('data-value', 'fy-1');
    const table = screen.getByTestId('income-tax-depreciation');
    expect(table).toHaveTextContent('Computers2 assets40%0.000.001,60,000.0065,000.0019,000.0076,000.00');
    expect(table).toHaveTextContent('Vehicles1 assetSales fetched 50,000.00 more than the block: a short-term capital gain.15%4,50,000.00');
    expect(table).toHaveTextContent('Total4,50,000.000.001,60,000.005,65,000.0019,000.0076,000.00');
    expect(screen.getByRole('status')).toHaveTextContent('Left out, with no Income Tax rate on the category: Signage (1 asset).');
  });

  it('changes the year and downloads the CSV', () => {
    render();
    changeField(screen.getByLabelText('Fiscal year'), { target: { value: 'fy-2' } });
    expect(asked.at(-1)).toBe('fy-2');
    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    expect(download).toHaveBeenCalledWith('fy-2', 'income-tax-depreciation-2026-27.csv');
  });

  it('says when no block has assets', () => {
    report = { ...report, blocks: [], withoutRate: [] };
    render();
    expect(screen.getByText('No assets in categories with an Income Tax rate yet.')).toBeInTheDocument();
  });
});

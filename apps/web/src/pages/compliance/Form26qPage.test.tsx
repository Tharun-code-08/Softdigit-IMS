import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { changeField } from '@/test/choose';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Form26q } from '@/hooks/compliance/use-tds-challans';
import { fiscalYearChoices, Form26qPage } from './Form26qPage';

// Slice 9.5: a quarter's Form 26Q data, the company's TAN, and the Form 16A certificates issued.

const recordMutate = vi.fn();
const settingsMutate = vi.fn();
const asked: { fiscalYear?: string; quarter?: number } = {};
let report: Form26q | undefined;

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname}{location.search}</output>;
}

vi.mock('@/hooks/compliance/use-tds-challans', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/compliance/use-tds-challans')>()),
  useForm26q: (fiscalYear: string, quarter: number) => {
    asked.fiscalYear = fiscalYear;
    asked.quarter = quarter;
    return { data: report, isLoading: false, error: null };
  },
  useRecordForm16a: () => ({ mutate: recordMutate, isPending: false }),
}));
vi.mock('@/hooks/accounting/use-accounting-status', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/accounting/use-accounting-status')>()),
  useUpdateBooksSettings: () => ({ mutate: settingsMutate, isPending: false }),
}));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/store/authStore', () => ({ useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u-1', shopId: 's-1' } }) }));
// Every permission but those denied by a test.
const denied = new Set<string>();
vi.mock('@/lib/permissions', () => ({ hasPermission: (_user: unknown, permission: string) => !denied.has(permission) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const page = () =>
  render(
    <MemoryRouter>
      <Form26qPage />
    </MemoryRouter>,
  );

describe('Form 26Q', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  beforeEach(() => {
    // The page opens on today's quarter, and the report below is the one of October to December 2026.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-15T06:00:00Z') });
    recordMutate.mockReset();
    settingsMutate.mockReset();
    denied.clear();
    report = {
      fiscalYear: '2026-27',
      quarter: 3,
      assessmentYear: '2027-28',
      period: { from: '2026-10-01', to: '2026-12-31' },
      dueDate: '2027-01-31',
      form16aDueDate: '2027-02-15',
      deductor: { name: 'Softdigit Traders', address: 'MG Road, Bengaluru', tan: null, pan: 'AAACW1234K' },
      challans: [{ id: 'ch-1', bsrCode: '0510032', challanSerial: '00123', depositDate: '2026-12-08', sectionCode: '194C', minorHead: '200', tds: '2100.00', surcharge: '0.00', cess: '0.00', interest: '0.00', fee: '0.00', other: '0.00', total: '2100.00', allocated: '2100.00', unallocated: '0.00', deductions: 1, interestDue: '63.00' }],
      deductees: [
        { documentType: 'BILL', documentId: 'bill-1', documentNumber: 'SBILL-00007', supplierId: 'v-1', supplierName: 'Tumkur Traders', pan: 'AABCT1332L', sectionCode: '194C', date: '2026-11-10', amount: '105000.00', rate: '2', tds: '2100.00', deposited: '2100.00', reason: null, certificateNumber: null, challan: { id: 'ch-1', bsrCode: '0510032', challanSerial: '00123', depositDate: '2026-12-08' } },
        { documentType: 'ADVANCE', documentId: 'adv-1', documentNumber: 'PAY-00003', supplierId: 'v-2', supplierName: 'Ravi Kumar', pan: null, sectionCode: '194J(b)', date: '2026-12-02', amount: '60000.00', rate: '20', tds: '12000.00', deposited: '0.00', reason: 'C', certificateNumber: null, challan: null },
      ],
      totals: { deductions: 2, amount: '165000.00', tds: '14100.00', deposited: '2100.00' },
      form16a: [
        { supplierId: 'v-2', supplierName: 'Ravi Kumar', pan: null, tds: '12000.00', certificate: null },
        { supplierId: 'v-1', supplierName: 'Tumkur Traders', pan: 'AABCT1332L', tds: '2100.00', certificate: { id: 'f-1', certificateNumber: 'GHJKLTZ', issuedOn: '2027-02-10', sentOn: null, remarks: null } },
      ],
      warnings: ["The company's TAN is not set, and Form 26Q is filed under it: enter it with the deductor's details", '1 deduction with ₹12000.00 of TDS is on no challan: record the challan it was paid with'],
    };
  });

  it('offers this financial year and the two before it', () => {
    expect(fiscalYearChoices('2026-11-22')).toEqual(['2026-27', '2025-26', '2024-25']);
    expect(fiscalYearChoices('2027-02-01')).toEqual(['2026-27', '2025-26', '2024-25']);
  });

  it("shows the quarter's deductor, what to look at, the challans and each deduction with its challan or reason", () => {
    page();
    changeField(screen.getByLabelText('Financial year'), { target: { value: '2025-26' } });
    changeField(screen.getByLabelText('Quarter'), { target: { value: '2' } });
    expect(asked).toEqual({ fiscalYear: '2025-26', quarter: 2 });
    expect(screen.getByTestId('form26q-deductor')).toHaveTextContent('TAN not set · PAN AAACW1234K');
    expect(screen.getByTestId('form26q-deductor')).toHaveTextContent('Form 26Q is due by 31 Jan 2027; Form 16A by 15 Feb 2027');
    expect(screen.getByTestId('form26q-warnings')).toHaveTextContent('is on no challan');
    expect(within(screen.getByTestId('form26q-challan-list')).getByRole('link', { name: '0510032 / 00123' })).toHaveAttribute('href', '/compliance/tds/challans?challan=ch-1');
    expect(screen.getByTestId('form26q-deductee-SBILL-00007')).toHaveTextContent('0510032 / 00123');
    const noPan = screen.getByTestId('form26q-deductee-PAY-00003');
    expect(noPan).toHaveTextContent('PANNOTAVBL');
    expect(noPan).toHaveTextContent('not paid');
    expect(noPan).toHaveTextContent('C · no PAN (higher rate)');
  });

  it("saves the company's TAN in capitals", () => {
    page();
    const save = screen.getByRole('button', { name: 'Save TAN' });
    changeField(screen.getByLabelText('TAN'), { target: { value: 'BLR12345B' } });
    expect(save).toBeDisabled();
    changeField(screen.getByLabelText('TAN'), { target: { value: 'blra12345b' } });
    fireEvent.click(save);
    expect(settingsMutate).toHaveBeenCalledWith({ tan: 'BLRA12345B' }, expect.anything());
  });

  it("leaves the TAN to those who manage the books' settings", () => {
    // The TAN is one of the books' settings (accounting:close); recording Form 16A is tax work (compliance:write).
    denied.add('accounting:close');
    page();
    expect(screen.queryByRole('button', { name: 'Save TAN' })).toBeNull();
    expect(screen.getByTestId('form26q-tan-hint')).toHaveTextContent("The TAN is set by someone who manages the books' settings");
    expect(within(screen.getByTestId('form16a-list')).getByRole('button', { name: 'Record' })).toBeInTheDocument();
  });

  it('records the Form 16A issued to a supplier for the quarter', () => {
    page();
    const list = screen.getByTestId('form16a-list');
    expect(list).toHaveTextContent('GHJKLTZ · issued 10 Feb 2027 · not sent yet');
    fireEvent.click(within(list).getByRole('button', { name: 'Record' }));
    const form = screen.getByTestId('form16a-record-v-2');
    changeField(within(form).getByLabelText('Certificate number'), { target: { value: 'qwertyz' } });
    changeField(within(form).getByLabelText('Issued on'), { target: { value: '2027-02-10' } });
    changeField(within(form).getByLabelText('Sent on'), { target: { value: '2027-02-11' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));
    expect(recordMutate).toHaveBeenCalledWith({ supplierId: 'v-2', fiscalYear: '2026-27', quarter: 3, certificateNumber: 'QWERTYZ', issuedOn: '2027-02-10', sentOn: '2027-02-11' }, expect.anything());
  });

  it('opens a challan whose row is clicked', () => {
    render(
      <MemoryRouter>
        <Form26qPage />
        <Where />
      </MemoryRouter>,
    );
    fireEvent.click(within(screen.getByTestId('form26q-challan-list')).getByText('194C'));
    expect(screen.getByTestId('where').textContent).toBe('/compliance/tds/challans?challan=ch-1');
  });
});

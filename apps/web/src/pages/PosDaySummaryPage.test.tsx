import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DayReport } from './PosDaySummaryPage';
import type { DaySummary } from '@/hooks/use-pos-day-summary';

vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));

const day: DaySummary = {
  shop: { id: 's-1', shopName: 'MG Road' },
  gstin: '29AAGCB7383J1Z4',
  date: '2026-11-23',
  sales: { invoices: 3, total: '354', tax: '54', creditNotes: 1, credited: '118', net: '236' },
  gst: {
    sections: [
      { section: 'B2B', documents: 0, taxable: '0.00', igst: '0.00', cgst: '0.00', sgst: '0.00', cess: '0.00' },
      { section: 'B2CS', documents: 4, taxable: '200.00', igst: '0.00', cgst: '18.00', sgst: '18.00', cess: '0.00' },
    ],
    b2cs: [{ supplyType: 'INTRA', placeOfSupply: '29', rate: '18', taxable: '200.00', igst: '0.00', cgst: '18.00', sgst: '18.00', cess: '0.00' }],
    warnings: ['One invoice has no HSN code'],
  },
  takings: { byMethod: { CASH: 236, UPI: 118 }, cash: '236', total: '354' },
  shifts: [
    { id: 'sh1', shopId: 's-1', posProfileId: 'p1', posProfile: { id: 'p1', name: 'Counter 1' }, businessDate: '2026-11-23', status: 'CLOSED', openingCash: '500', openedAt: '2026-11-23T03:30:00.000Z', openedByName: 'Asha', salesCount: 3, salesTotal: '354', paymentTotals: { CASH: 236, UPI: 118 }, cashSales: '236', expectedCash: '736', actualCash: '730', variance: '-6', varianceReason: 'Change', closedAt: '2026-11-23T12:30:00.000Z', closedByName: 'Asha' },
  ],
  closing: null,
};

const renderReport = (value: DaySummary) =>
  render(
    <MemoryRouter>
      <DayReport day={value} />
    </MemoryRouter>,
  );

describe('DayReport (B4c)', () => {
  it("shows the shop's day: net sales, the cash taken, the GST sections and the B2C small rows", () => {
    renderReport(day);
    const report = screen.getByTestId('day-report');
    expect(report).toHaveTextContent('MG Road · GSTIN 29AAGCB7383J1Z4 · 23 November 2026');
    expect(screen.getByTestId('day-net')).toHaveTextContent('₹236.00');
    expect(within(screen.getByRole('region', { name: 'Money taken' })).getByText('UPI').nextSibling).toHaveTextContent('₹118.00');
    expect(screen.getByTestId('day-cash')).toHaveTextContent('₹236.00');
    // Only sections with documents.
    expect(screen.queryByTestId('gst-section-B2B')).toBeNull();
    expect(screen.getByTestId('gst-section-B2CS')).toHaveTextContent('Other sales to unregistered buyers (B2C small)4₹200.00₹18.00₹18.00');
    expect(screen.getByTestId('b2cs-table')).toHaveTextContent('Karnataka (29)Within the state18%₹200.00');
    expect(report).toHaveTextContent('One invoice has no HSN code');
    expect(within(screen.getByRole('region', { name: 'Tills and closing' })).getByText(/Counter 1/)).toBeInTheDocument();
    expect(report).toHaveTextContent('Counted ₹730.00 · short ₹6.00');
    expect(screen.getByTestId('day-closing')).toHaveTextContent('The store day isn’t open yet.');
  });

  it('shows a quiet day, and the store closing once counted', () => {
    renderReport({
      ...day,
      gstin: null,
      sales: { invoices: 0, total: '0', tax: '0', creditNotes: 0, credited: '0', net: '0' },
      gst: { sections: [], b2cs: [], warnings: [] },
      takings: { byMethod: {}, cash: '0', total: '0' },
      shifts: [],
      closing: { id: 'c1', status: 'PENDING_APPROVAL', openingCash: '0', expectedCash: '736', actualCash: '740', variance: '4', varianceReason: 'Found' },
    });
    expect(screen.getByText('Nothing taken this day.')).toBeInTheDocument();
    expect(screen.getByText('No GST documents this day.')).toBeInTheDocument();
    expect(screen.getByText('No till shifts this day.')).toBeInTheDocument();
    expect(screen.getByTestId('day-closing')).toHaveTextContent('Store closing: Counted, awaiting approval');
    expect(screen.getByTestId('day-closing')).toHaveTextContent('Counted ₹740.00 · expected ₹736.00 · over ₹4.00');
    // A server from before says only what was expected.
    expect(screen.queryByText('Opening cash')).toBeNull();
  });

  it('says what the expected cash is made of, with what was paid from the drawer, once the day is counted', () => {
    const closing = { id: 'c1', status: 'PENDING_APPROVAL', openingCash: '500', cashSales: '236', cashRefunds: '36', cashExpenses: '200', expectedCash: '500', actualCash: '500', variance: '0', varianceReason: null };
    const { unmount } = renderReport({ ...day, closing });
    const parts = screen.getByTestId('day-closing');
    const figure = (label: string) => within(parts).getByText(label).nextSibling?.textContent;
    const signed = (label: string) => Number(figure(label)!.replace('−', '-').replace(/[^\d.-]/g, ''));
    expect(figure('Cash expenses and suppliers paid in cash')).toBe('− ₹200.00');
    const sum = ['Opening cash', 'Cash received', 'Handed back in cash', 'Cash expenses and suppliers paid in cash'].reduce((total, label) => total + signed(label), 0);
    expect(sum).toBe(signed('Expected cash'));
    unmount();

    // Until then the closing holds no figures.
    renderReport({ ...day, closing: { ...closing, status: 'DRAFT', cashSales: '0', cashRefunds: '0', cashExpenses: '0', expectedCash: '0', actualCash: null } });
    expect(screen.queryByText('Opening cash')).toBeNull();
  });
});

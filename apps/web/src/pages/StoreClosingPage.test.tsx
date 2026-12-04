import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { DayShifts } from './StoreClosingPage';

describe('DayShifts (B4b)', () => {
  it("lists the day's till shifts: each closed one's float and count, and an open one to close first", () => {
    render(
      <DayShifts
        shifts={[
          { id: 's1', status: 'CLOSED', posProfile: { name: 'Counter 1' }, openingCash: '500', openedAt: '2026-11-23T03:30:00.000Z', closedAt: '2026-11-23T08:30:00.000Z', expectedCash: '736', actualCash: '730', variance: '-6', varianceReason: 'Change given twice' },
          { id: 's2', status: 'OPEN', posProfile: null, openingCash: '200', openedAt: '2026-11-23T09:00:00.000Z', closedAt: null, expectedCash: '200', actualCash: null, variance: '0', varianceReason: null },
        ]}
      />,
    );
    const list = screen.getByTestId('closing-shifts');
    expect(list).toHaveTextContent('Counter 1');
    expect(list).toHaveTextContent('Float ₹500.00 · expected ₹736.00 · counted ₹730.00 · short ₹6.00 (Change given twice)');
    expect(list).toHaveTextContent('Shop till');
    expect(list).toHaveTextContent('Still open: close it on the till before submitting');
  });

  it("shows a blind count's shifts (no customer_payment:read) without money", () => {
    render(<DayShifts shifts={[{ id: 's1', status: 'CLOSED', posProfile: { name: 'Counter 1' }, openingCash: '500', openedAt: '2026-11-23T03:30:00.000Z', closedAt: '2026-11-23T08:30:00.000Z' }]} />);
    const list = screen.getByTestId('closing-shifts');
    expect(list).toHaveTextContent('Float ₹500.00 · closed');
    expect(list).not.toHaveTextContent('expected');
    expect(list).not.toHaveTextContent('counted');
  });

  it('shows nothing for a day without shifts', () => {
    const { container } = render(<DayShifts shifts={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});

import { useState } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { LineUnitSelect } from './LineUnitSelect';

const BOX = { id: 'box', code: 'BOX', name: 'Boxes', wholeNumber: true, isActive: true };
const state: { units: unknown } = { units: null };
vi.mock('@/hooks/use-units', () => ({ useProductUnits: (id: string | null) => ({ data: id ? state.units : undefined }) }));

/** A line as the receipt form keeps it. */
function Line({ initial, defaultFor }: { initial: { productId: string; uom: string; quantity: number; rate: number }; defaultFor?: 'purchase' | 'sales' }) {
  const [line, setLine] = useState({ ...initial, factor: 1 });
  return (
    <>
      <LineUnitSelect productId={line.productId} uom={line.uom} quantity={line.quantity} rate={line.rate} label="Unit, line 1" defaultFor={defaultFor} onChange={(uom, rate, factor) => setLine((l) => ({ ...l, uom, rate, factor }))} />
      <output data-testid="line">{`${line.uom} @ ${line.rate}`}</output>
      <output data-testid="factor">{line.factor}</output>
      <button type="button" onClick={() => setLine((l) => ({ ...l, productId: 'p1', uom: 'pcs', rate: 50 }))}>Pick product</button>
    </>
  );
}

describe('LineUnitSelect (B3.1b)', () => {
  beforeEach(() => {
    state.units = { productId: 'p1', stockUnit: 'PCS', units: [{ uomId: 'box', factor: '12', isPurchaseDefault: true, isSalesDefault: false, uom: BOX }] };
  });

  it('shows the unit of a product without other units, as before', () => {
    state.units = { productId: 'p1', stockUnit: 'PCS', units: [] };
    render(<Line initial={{ productId: 'p1', uom: 'pcs', quantity: 3, rate: 50 }} />);
    expect(screen.getByLabelText('Unit, line 1')).toHaveValue('pcs');
    expect(screen.getByLabelText('Unit, line 1')).toHaveAttribute('readonly');
  });

  it('starts a newly picked product in its purchase default, at the rate for that unit', () => {
    render(<Line initial={{ productId: '', uom: '', quantity: 2, rate: 0 }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Pick product' }));
    expect(screen.getByTestId('line')).toHaveTextContent('BOX @ 600');
    expect(screen.getByTestId('line-stock-qty')).toHaveTextContent('= 24 PCS');
  });

  it('rescales the rate when the unit changes, and keeps a loaded line in its unit', () => {
    render(<Line initial={{ productId: 'p1', uom: 'BOX', quantity: 2, rate: 600 }} />);
    // A line loaded for editing keeps the unit it was entered in.
    expect(screen.getByTestId('line')).toHaveTextContent('BOX @ 600');
    fireEvent.change(screen.getByLabelText('Unit, line 1'), { target: { value: 'PCS' } });
    expect(screen.getByTestId('line')).toHaveTextContent('PCS @ 50');
    expect(screen.queryByTestId('line-stock-qty')).toBeNull();
    fireEvent.change(screen.getByLabelText('Unit, line 1'), { target: { value: 'BOX' } });
    expect(screen.getByTestId('line')).toHaveTextContent('BOX @ 600');
  });

  it('counts a box by the size it was ordered in, also when the product has no boxes any more', () => {
    for (const units of [[{ uomId: 'box', factor: '10', isPurchaseDefault: false, isSalesDefault: false, uom: BOX }], []]) {
      state.units = { productId: 'p1', stockUnit: 'PCS', units };
      const { unmount } = render(<LineUnitSelect productId="p1" uom="BOX" quantity={2} rate={600} label="Unit" sizes={[{ code: 'BOX', factor: 12 }]} onChange={vi.fn()} />);
      expect(screen.getByLabelText('Unit')).toHaveValue('BOX');
      expect(screen.getByTestId('line-stock-qty')).toHaveTextContent('= 24 PCS');
      unmount();
    }
  });

  it('starts a sales line in the sales default, and reports how many stock units the unit holds (B3.1c)', () => {
    const CTN = { id: 'ctn', code: 'CTN', name: 'Cartons', wholeNumber: true, isActive: true };
    state.units = {
      productId: 'p1',
      stockUnit: 'PCS',
      units: [
        { uomId: 'box', factor: '12', isPurchaseDefault: true, isSalesDefault: false, uom: BOX },
        { uomId: 'ctn', factor: '48', isPurchaseDefault: false, isSalesDefault: true, uom: CTN },
      ],
    };
    render(<Line initial={{ productId: '', uom: '', quantity: 1, rate: 0 }} defaultFor="sales" />);
    fireEvent.click(screen.getByRole('button', { name: 'Pick product' }));
    expect(screen.getByTestId('line')).toHaveTextContent('CTN @ 2400');
    expect(screen.getByTestId('factor')).toHaveTextContent('48');
    fireEvent.change(screen.getByLabelText('Unit, line 1'), { target: { value: 'BOX' } });
    expect(screen.getByTestId('line')).toHaveTextContent('BOX @ 600');
    expect(screen.getByTestId('factor')).toHaveTextContent('12');
  });
});

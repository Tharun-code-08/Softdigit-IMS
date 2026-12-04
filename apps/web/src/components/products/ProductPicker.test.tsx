import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ProductPicker, searchProducts, type PickableProduct } from './ProductPicker';

const products: PickableProduct[] = [
  { id: 'p1', productCode: 'RICE-5', description: 'Basmati rice 5 kg', category: 'Grocery', sellingPrice: 540, currentStock: 12, uom: 'PCS' },
  { id: 'p2', productCode: 'OIL-1', description: 'Sunflower oil 1 L', brand: 'Sunrise', sellingPrice: 160 },
  { id: 'p3', productCode: 'SOAP', description: 'Bath soap rice bran', sellingPrice: 45 },
  { id: 'p4', productCode: 'TSHIRT', description: 'T-shirt', isTemplate: true },
];

function Harness({ onSelect = vi.fn(), leading, typed }: { onSelect?: (p: PickableProduct) => void; leading?: (typed: string) => void; typed?: boolean }) {
  const [value, setValue] = useState('');
  return (
    <form onSubmit={(e) => { e.preventDefault(); throw new Error('submitted'); }}>
      <ProductPicker
        products={products}
        value={value}
        price="selling"
        ariaLabel="Line 1 product"
        leadingOption={leading ? { label: 'Service line', onSelect: leading, typedLabel: typed ? (t) => `Add “${t}” as a service line` : undefined } : undefined}
        onSelect={(p) => {
          setValue(p.id);
          onSelect(p);
        }}
      />
    </form>
  );
}

describe('searchProducts', () => {
  it('matches every word typed against code, name, brand and category, best first', () => {
    expect(searchProducts(products, 'rice').map((p) => p.id)).toEqual(['p1', 'p3']);
    expect(searchProducts(products, 'oil sunrise').map((p) => p.id)).toEqual(['p2']);
    expect(searchProducts(products, 'grocery').map((p) => p.id)).toEqual(['p1']);
    expect(searchProducts(products, 'soap')[0].id).toBe('p3');
    expect(searchProducts(products, 'nothing like it')).toEqual([]);
  });

  it('lists everything (up to the limit) before anything is typed', () => {
    expect(searchProducts(products, '  ', 2).map((p) => p.id)).toEqual(['p1', 'p2']);
  });
});

describe('ProductPicker', () => {
  it('drops down the matching products as you type and picks one with Enter', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(<Harness onSelect={onSelect} />);
    const box = screen.getByRole('combobox', { name: 'Line 1 product' });
    await user.type(box, 'rice');
    const options = screen.getAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual([
      expect.stringContaining('RICE-5 — Basmati rice 5 kg'),
      expect.stringContaining('SOAP — Bath soap rice bran'),
    ]);
    expect(options[0]).toHaveTextContent('12 PCS in stock');
    await user.keyboard('{ArrowDown}{Enter}');
    expect(onSelect).toHaveBeenCalledWith(products[2]);
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(box).toHaveValue('SOAP — Bath soap rice bran');
  });

  it('picks with a click, and a scanned code plus Enter picks that product', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(<Harness onSelect={onSelect} />);
    const box = screen.getByRole('combobox', { name: 'Line 1 product' });
    await user.type(box, 'oil');
    await user.click(screen.getByRole('option', { name: /OIL-1/ }));
    expect(onSelect).toHaveBeenLastCalledWith(products[1]);

    await user.clear(box);
    await user.type(box, 'rice-5{Enter}');
    expect(onSelect).toHaveBeenLastCalledWith(products[0]);
  });

  it('says when nothing matches, and Escape puts back the picked product', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const box = screen.getByRole('combobox', { name: 'Line 1 product' });
    await user.type(box, 'oil{Enter}');
    await user.type(box, 'zzz');
    expect(screen.getByText('No products match “zzz”')).toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(box).toHaveValue('OIL-1 — Sunflower oil 1 L');
  });

  it('opens the full list on click and offers the leading option first', async () => {
    const user = userEvent.setup();
    const leading = vi.fn();
    render(<Harness leading={leading} />);
    await user.click(screen.getByRole('combobox', { name: 'Line 1 product' }));
    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(5);
    expect(options[0]).toHaveTextContent('Service line');
    expect(options[4]).toHaveTextContent('pick variants');
    await user.click(options[0]);
    expect(leading).toHaveBeenCalled();
  });

  it('keeps typed text that is not a product: Enter makes it the typed entry', async () => {
    const user = userEvent.setup();
    const leading = vi.fn();
    render(<Harness leading={leading} typed />);
    const box = screen.getByRole('combobox', { name: 'Line 1 product' });
    await user.type(box, 'Fitting charges');
    expect(screen.getByText('No products match “Fitting charges”')).toBeInTheDocument();
    expect(screen.getByRole('option')).toHaveTextContent('Add “Fitting charges” as a service line');
    await user.keyboard('{Enter}');
    expect(leading).toHaveBeenCalledWith('Fitting charges');
  });

  it('Tab out of unmatched text also keeps it, and the typed entry comes after real matches', async () => {
    const user = userEvent.setup();
    const leading = vi.fn();
    const onSelect = vi.fn();
    render(<Harness leading={leading} onSelect={onSelect} typed />);
    const box = screen.getByRole('combobox', { name: 'Line 1 product' });
    await user.type(box, 'Transport');
    await user.tab();
    expect(leading).toHaveBeenCalledWith('Transport');

    await user.clear(box);
    await user.type(box, 'rice');
    const options = screen.getAllByRole('option');
    expect(options.map((o) => o.textContent)).toEqual([
      expect.stringContaining('RICE-5'),
      expect.stringContaining('SOAP'),
      'Add “rice” as a service line',
    ]);
    await user.keyboard('{Enter}');
    expect(onSelect).toHaveBeenLastCalledWith(products[0]);
  });

  it('without a typed label, the leading option is only offered before anything is typed', async () => {
    const user = userEvent.setup();
    const leading = vi.fn();
    render(<Harness leading={leading} />);
    await user.type(screen.getByRole('combobox', { name: 'Line 1 product' }), 'zzz{Enter}');
    expect(screen.queryByRole('option')).not.toBeInTheDocument();
    expect(leading).not.toHaveBeenCalled();
  });
});

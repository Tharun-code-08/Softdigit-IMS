import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { Product } from '@/hooks/use-products';
import { BarcodePrintPage, labelProduct, PreviewBarcodeLabel } from './BarcodePrintPage';

const widget = { id: 'p1', productCode: 'SKU-1', description: 'Widget', uom: 'pcs', sellingPrice: 50, mrp: 60 } as unknown as Product;
const generate = vi.fn();
const state: { barcodes: { id: string; barcode: string; barcodeType: string; isPrimary: boolean; uomId: string | null }[] } = { barcodes: [] };

vi.mock('@/hooks/use-products', () => ({ useProducts: () => ({ data: { items: [] } }), useProduct: () => ({ data: widget }) }));
vi.mock('@/hooks/use-units', () => ({
  useProductUnits: () => ({ data: { productId: 'p1', stockUnit: 'PCS', units: [{ uomId: 'box', factor: '12', isPurchaseDefault: false, isSalesDefault: false, uom: { id: 'box', code: 'BOX', name: 'Boxes', wholeNumber: true, isActive: true } }] } }),
}));
vi.mock('@/hooks/use-barcodes', () => ({ useProductBarcodes: () => ({ data: state.barcodes }), useGenerateUnitBarcode: () => ({ mutate: generate, isPending: false }) }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('@/hooks/use-breadcrumbs', () => ({ useBreadcrumbs: () => ({ items: [], subtitle: undefined }) }));
vi.mock('@/lib/print-html', () => ({ printHtmlDocument: vi.fn() }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

describe('labels per unit (B3.1d)', () => {
  it("prints a box label with the box's barcode, its name and the box price and MRP", () => {
    expect(labelProduct({ product: widget, qty: 1 })).toBe(widget);
    expect(labelProduct({ product: widget, qty: 1, unit: { uomId: 'box', code: 'BOX', factor: 12, barcode: 'SKU-1-BOX' } })).toMatchObject({
      description: 'Widget · BOX of 12',
      productCode: 'SKU-1-BOX',
      sellingPrice: 600,
      mrp: 720,
    });
    // No barcode on the box yet: none printed (never the piece's).
    expect(labelProduct({ product: widget, qty: 1, unit: { uomId: 'box', code: 'BOX', factor: 12, barcode: null } }).productCode).toBe('');
  });

  it('switches a queued product to box labels, and offers to make the box barcode', () => {
    state.barcodes = [];
    render(
      <MemoryRouter initialEntries={['/barcodes/print?productId=p1']}>
        <BarcodePrintPage />
      </MemoryRouter>,
    );
    fireEvent.change(screen.getByLabelText('Label unit for Widget'), { target: { value: 'box' } });
    fireEvent.click(screen.getByRole('button', { name: 'No BOX barcode yet: make one' }));
    expect(generate).toHaveBeenCalledWith({ productId: 'p1', uomId: 'box' }, expect.anything());
    expect(screen.getAllByText('Widget · BOX of 12').length).toBeGreaterThan(0);
  });
});

describe('label preview', () => {
  it('redraws the bars shorter when the MRP line appears, and taller when it goes', () => {
    const ctx = { scale: vi.fn(), fillRect: vi.fn(), fillText: vi.fn() } as unknown as CanvasRenderingContext2D;
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never);
    const options = { size: 'medium' as const, showName: true, showBarcode: true, showPrice: true, showMrp: true, showSku: false };
    const noMrp = { ...widget, mrp: null } as unknown as Product;
    const { container, rerender } = render(<PreviewBarcodeLabel product={noMrp} options={options} />);
    const canvas = () => container.querySelector('canvas') as HTMLCanvasElement;
    const tall = canvas().style.height;

    // Same product code, now with an MRP: the bars make room for the MRP line.
    rerender(<PreviewBarcodeLabel product={widget} options={options} />);
    expect(screen.getByText('MRP ₹60.00 (incl. of all taxes)')).toBeInTheDocument();
    expect(parseFloat(canvas().style.height)).toBeLessThan(parseFloat(tall));

    rerender(<PreviewBarcodeLabel product={noMrp} options={options} />);
    expect(canvas().style.height).toBe(tall);
    getContext.mockRestore();
  });
});

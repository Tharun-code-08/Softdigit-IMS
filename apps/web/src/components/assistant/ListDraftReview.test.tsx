import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { AssistantDraft, DraftList, DraftListLine } from '@/api/assistant';
import { DraftCard } from './assistant-parts';
import { ListDraftReview } from './ListDraftReview';

const line = (index: number, over: Partial<DraftListLine> = {}): DraftListLine => ({
  index,
  name: `Item ${index}`,
  written: `Item ${index}`,
  productId: `p-${index}`,
  label: `Item ${index} 1kg`,
  suggestions: [],
  isNew: false,
  unit: 'bag',
  quantity: 10,
  rate: 100,
  rateFromCatalog: false,
  sellingPrice: null,
  removed: false,
  removedWhy: null,
  doubts: [],
  ...over,
});
const list = (over: Partial<DraftList> = {}): DraftList => ({
  version: 3,
  action: 'purchase_order',
  readingNumber: 7,
  supplier: 'Ravi Traders',
  supplierOnFile: true,
  warehouse: 'Main shop',
  date: '2026-12-10',
  remarks: null,
  total: 1000,
  lines: [line(1)],
  blockers: [],
  ...over,
});
const draft = (l: DraftList, over: Partial<AssistantDraft> = {}): AssistantDraft => ({
  id: 'task-1',
  taskNumber: 12,
  type: 'reading.po',
  summary: 'PO draft',
  status: 'WAITING_APPROVAL',
  createdAt: '2026-12-10T00:00:00.000Z',
  list: l,
  ...over,
});

describe('ListDraftReview', () => {
  it('sends a changed quantity as a named edit when the person leaves the box, and nothing when it is unchanged', () => {
    const onEdit = vi.fn();
    render(<ListDraftReview list={list()} readOnly={false} saving={false} onEdit={onEdit} />);
    const qty = screen.getByLabelText('Quantity of line 1');
    fireEvent.blur(qty);
    expect(onEdit).not.toHaveBeenCalled();
    fireEvent.change(qty, { target: { value: '25' } });
    fireEvent.blur(qty);
    expect(onEdit).toHaveBeenCalledWith([{ op: 'set', line: 1, field: 'quantity', value: 25 }]);
  });

  it('puts back what a box had when what was typed is not a number', () => {
    const onEdit = vi.fn();
    render(<ListDraftReview list={list()} readOnly={false} saving={false} onEdit={onEdit} />);
    const rate = screen.getByLabelText('Rate of line 1') as HTMLInputElement;
    fireEvent.change(rate, { target: { value: 'abc' } });
    fireEvent.blur(rate);
    expect(rate.value).toBe('100');
    expect(onEdit).not.toHaveBeenCalled();
  });

  it('points a line at another product, adds it as a new one, leaves it out, and puts it back', () => {
    const onEdit = vi.fn();
    const l = list({
      lines: [
        line(1, { productId: null, label: null, suggestions: [{ id: 'p-9', label: 'Parle-G 100g' }] }),
        line(2, { removed: true, removedWhy: 'crossed_out', name: 'Soap' }),
      ],
      blockers: [{ line: 1, text: 'Line 1 (Item 1): not in your products: pick the right one, or add it as a new product' }],
    });
    render(<ListDraftReview list={l} readOnly={false} saving={false} onEdit={onEdit} />);
    const pick = screen.getByLabelText('Product for line 1');
    fireEvent.change(pick, { target: { value: 'use:p-9' } });
    expect(onEdit).toHaveBeenLastCalledWith([{ op: 'use_product', line: 1, productId: 'p-9', label: 'Parle-G 100g' }]);
    fireEvent.change(pick, { target: { value: 'new' } });
    expect(onEdit).toHaveBeenLastCalledWith([{ op: 'make_new', line: 1, value: true }]);
    fireEvent.click(screen.getByRole('button', { name: 'Leave out line 1' }));
    expect(onEdit).toHaveBeenLastCalledWith([{ op: 'remove', line: 1 }]);
    expect(screen.getByText(/crossed out on the paper/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Put back' }));
    expect(onEdit).toHaveBeenLastCalledWith([{ op: 'restore', line: 2 }]);
    fireEvent.click(screen.getByRole('button', { name: 'Add the unknown ones as new products' }));
    expect(onEdit).toHaveBeenLastCalledWith([{ op: 'add_new_products' }]);
  });

  it('shows what the reading was unsure of and lets the person confirm the line', () => {
    const onEdit = vi.fn();
    render(<ListDraftReview list={list({ lines: [line(1, { doubts: [{ fields: ['quantity'], text: 'The quantity could be 10 or 18.' }] })] })} readOnly={false} saving={false} onEdit={onEdit} />);
    expect(screen.getByText('The quantity could be 10 or 18.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'It is right as shown' }));
    expect(onEdit).toHaveBeenCalledWith([{ op: 'confirm', line: 1 }]);
  });

  it('lets the supplier be typed, since the paper often has none', () => {
    const onEdit = vi.fn();
    render(<ListDraftReview list={list({ supplier: null })} readOnly={false} saving={false} onEdit={onEdit} />);
    const supplier = screen.getByLabelText('Supplier');
    fireEvent.change(supplier, { target: { value: 'Ravi Traders' } });
    fireEvent.blur(supplier);
    expect(onEdit).toHaveBeenCalledWith([{ op: 'header', field: 'supplier', value: 'Ravi Traders' }]);
  });

  it('cannot be changed when read-only', () => {
    render(<ListDraftReview list={list()} readOnly saving={false} onEdit={vi.fn()} />);
    expect(screen.getByLabelText('Quantity of line 1')).toBeDisabled();
    expect(screen.getByLabelText('Product for line 1')).toBeDisabled();
  });

  it('shows a product list without quantities and asks for selling prices', () => {
    const onEdit = vi.fn();
    const l = list({ action: 'add_products', total: null, lines: [line(1, { productId: null, isNew: true, rate: 20, sellingPrice: null })] });
    render(<ListDraftReview list={l} readOnly={false} saving={false} onEdit={onEdit} />);
    expect(screen.queryByLabelText('Quantity of line 1')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Selling price = purchase price' }));
    expect(onEdit).toHaveBeenCalledWith([{ op: 'selling_price_same_as_purchase' }]);
    expect(screen.getByLabelText('Selling price of line 1')).toBeInTheDocument();
  });
});

describe('ListDraftReview: what the person has to choose', () => {
  it('shows each choice as a list and sends the picked one', () => {
    const onEdit = vi.fn();
    const options = [
      { id: 'g1', label: 'GR-00012 (2026-12-10)' },
      { id: 'new', label: 'Receive these goods now' },
    ];
    const bill = list({ action: 'supplier_bill', total: null, asks: [{ field: 'document', label: 'Goods receipt', question: 'Which goods receipt is this bill for?', none: '', options, chosen: null }] });
    render(<ListDraftReview list={bill} readOnly={false} saving={false} onEdit={onEdit} />);
    fireEvent.change(screen.getByLabelText('Goods receipt'), { target: { value: 'new' } });
    expect(onEdit).toHaveBeenCalledWith([{ op: 'header', field: 'document', value: 'new' }]);
  });
});

describe('DraftCard with a list', () => {
  const noop = () => undefined;
  it('keeps Approve off while something is in the way, and says what', () => {
    const l = list({ blockers: [{ line: 1, text: 'Line 1 (Item 1): the rate is missing' }] });
    render(<DraftCard draft={draft(l)} busy={null} onApprove={noop} onCancel={noop} onEdit={noop} />);
    expect(screen.getByRole('button', { name: /Approve/ })).toBeDisabled();
    expect(within(screen.getByRole('status')).getByText('Line 1 (Item 1): the rate is missing')).toBeInTheDocument();
  });

  it('approves once nothing blocks it', () => {
    const onApprove = vi.fn();
    render(<DraftCard draft={draft(list())} busy={null} onApprove={onApprove} onCancel={noop} onEdit={noop} />);
    fireEvent.click(screen.getByRole('button', { name: /Approve/ }));
    expect(onApprove).toHaveBeenCalled();
  });

  it('offers Retry, not Approve, for a list that stopped partway, and does not let it be edited', () => {
    const onRetry = vi.fn();
    render(<DraftCard draft={draft(list(), { status: 'FAILED' })} busy={null} onApprove={noop} onCancel={noop} onRetry={onRetry} onEdit={noop} />);
    expect(screen.getByText(/stopped partway/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Approve/ })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Quantity of line 1')).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /Retry the rest/ }));
    expect(onRetry).toHaveBeenCalled();
  });

  it('still shows a draft without a list as its text', () => {
    render(<DraftCard draft={draft(list(), { list: undefined, summary: 'Receive 10 pens from Acme' })} busy={null} onApprove={noop} onCancel={noop} />);
    expect(screen.getByText('Receive 10 pens from Acme')).toBeInTheDocument();
  });

  it('offers opening stock on a product list only, and sends the choice as an edit', () => {
    const onEdit = vi.fn();
    const { rerender } = render(<ListDraftReview list={list()} readOnly={false} saving={false} onEdit={onEdit} />);
    expect(screen.queryByLabelText('Record the quantities as opening stock')).not.toBeInTheDocument();
    rerender(<ListDraftReview list={list({ action: 'add_products', openingStock: false })} readOnly={false} saving={false} onEdit={onEdit} />);
    fireEvent.click(screen.getByLabelText('Record the quantities as opening stock'));
    expect(onEdit).toHaveBeenCalledWith([{ op: 'record_opening_stock', value: true }]);
  });

  it('points out products picked from close names, and a supplier who will be added', () => {
    render(<ListDraftReview list={list({ supplierOnFile: false, supplierIsNew: true, lines: [line(1, { guessed: true, written: 'parleg' })] })} readOnly={false} saving={false} onEdit={vi.fn()} />);
    expect(screen.getByText(/Closest matches, please check: line 1 “parleg”/)).toBeInTheDocument();
    expect(screen.getByText(/new: added when you approve/)).toBeInTheDocument();
  });
});

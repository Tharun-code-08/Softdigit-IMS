import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { LinkedDocuments } from './LinkedDocuments';

afterEach(cleanup);

describe('LinkedDocuments (apps plan S14)', () => {
  it('lists each document with a link, date, status and amount', () => {
    render(
      <MemoryRouter>
        <LinkedDocuments title="Supplier bills" documents={[{ id: 'b1', number: 'SBILL-7', to: '/supplier-bills/b1', date: '2026-11-15', status: 'PARTIALLY_PAID', amount: '1180' }]} />
      </MemoryRouter>,
    );
    const list = screen.getByRole('list', { name: 'Supplier bills' });
    expect(within(list).getByRole('link', { name: 'SBILL-7' })).toHaveAttribute('href', '/supplier-bills/b1');
    expect(list).toHaveTextContent('partially paid');
    expect(list).toHaveTextContent('1,180.00');
  });

  it('shows nothing when there are no documents', () => {
    const { container } = render(<MemoryRouter><LinkedDocuments title="Invoices" documents={[]} /></MemoryRouter>);
    expect(container).toBeEmptyDOMElement();
  });
});

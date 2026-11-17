import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DocumentLink } from './DocumentLink';

afterEach(cleanup);

const show = (sourceType: string | null, sourceId: string | null) =>
  render(<MemoryRouter><DocumentLink sourceType={sourceType} sourceId={sourceId}>DOC-1</DocumentLink></MemoryRouter>);

describe('DocumentLink (apps plan S12)', () => {
  it('links a document with a page', () => {
    show('SUPPLIER_PAYMENT', 'sp1');
    expect(screen.getByRole('link', { name: 'DOC-1' })).toHaveAttribute('href', '/supplier-payments/sp1');
  });

  it('leaves a source without a page as text', () => {
    show('PERIOD_CLOSING', 'x');
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText('DOC-1')).toBeInTheDocument();
  });

  it('leaves a line without a source id as text', () => {
    show('INVOICE', null);
    expect(screen.queryByRole('link')).toBeNull();
  });
});

import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { QueryState } from './query-state';

const base = { data: undefined as string[] | undefined, isLoading: false, isError: false, error: null as unknown, refetch: vi.fn() };

describe('QueryState', () => {
  it('shows a skeleton while loading', () => {
    render(<QueryState query={{ ...base, isLoading: true }} what="rules">{() => 'rows'}</QueryState>);
    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(screen.queryByText('rows')).not.toBeInTheDocument();
  });

  it('shows a failed request as an error with Retry, not as empty', () => {
    const refetch = vi.fn();
    render(<QueryState query={{ ...base, isError: true, error: new Error('boom'), refetch }} what="rules">{() => 'rows'}</QueryState>);
    expect(screen.getByRole('alert')).toHaveTextContent('boom');
    expect(screen.queryByText('No rules yet')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(refetch).toHaveBeenCalled();
  });

  it('lets an expected error render its own state', () => {
    render(
      <QueryState query={{ ...base, isError: true, error: { response: { status: 409 } } }} what="report" renderError={() => <p>Set up the books</p>}>
        {() => 'rows'}
      </QueryState>,
    );
    expect(screen.getByText('Set up the books')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows the empty state for an empty list and children otherwise', () => {
    const { rerender } = render(<QueryState query={{ ...base, data: [] }} what="rules">{() => 'rows'}</QueryState>);
    expect(screen.getByText('No rules yet')).toBeInTheDocument();
    rerender(<QueryState query={{ ...base, data: ['a'] }} what="rules">{(d) => `rows:${d.length}`}</QueryState>);
    expect(screen.getByText('rows:1')).toBeInTheDocument();
  });
});

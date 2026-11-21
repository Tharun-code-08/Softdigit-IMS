import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { StatusBadge } from './StatusBadge';

describe('StatusBadge', () => {
  it('renders DRAFT and POSTED variants', () => {
    const { rerender } = render(<StatusBadge status="DRAFT" />);
    expect(screen.getByTestId('status-badge')).toHaveTextContent('Draft');
    rerender(<StatusBadge status="POSTED" />);
    expect(screen.getByTestId('status-badge')).toHaveTextContent('Posted');
  });

  it('shows multi-word statuses in sentence case', () => {
    render(<StatusBadge status="PENDING_APPROVAL" />);
    expect(screen.getByTestId('status-badge')).toHaveTextContent(/^Pending approval$/);
  });
});

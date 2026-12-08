import { describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { useConfirm } from './use-confirm';

function Harness() {
  const { confirm, confirmDialog } = useConfirm();
  const [result, setResult] = useState('none');
  return (
    <>
      <button onClick={async () => setResult(String(await confirm({ title: 'Delete this rule?', confirmLabel: 'Delete', variant: 'destructive' })))}>
        open
      </button>
      <p>result:{result}</p>
      {confirmDialog}
    </>
  );
}

describe('useConfirm', () => {
  it('resolves true on confirm', async () => {
    render(<Harness />);
    fireEvent.click(screen.getByText('open'));
    expect(await screen.findByText('Delete this rule?')).toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Delete' })));
    expect(screen.getByText('result:true')).toBeInTheDocument();
  });

  it('resolves false on cancel', async () => {
    render(<Harness />);
    fireEvent.click(screen.getByText('open'));
    await screen.findByText('Delete this rule?');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Cancel' })));
    expect(screen.getByText('result:false')).toBeInTheDocument();
  });
});

import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChangeEvent } from 'react';
import { toast } from 'sonner';
import { onAmount } from './amount-input';

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));

const type = (value: string) => {
  const set = vi.fn();
  onAmount(set)({ target: { value } } as ChangeEvent<HTMLInputElement>);
  return set;
};

describe('onAmount', () => {
  beforeEach(() => vi.clearAllMocks());

  it('keeps digits and the point', () => {
    expect(type('₹1,234.50')).toHaveBeenCalledWith('1234.50');
    expect(type('')).toHaveBeenCalledWith('');
    expect(toast.error).not.toHaveBeenCalled();
  });

  it.each(['-5', '5-', '−5', '(5.00)', '-'])('refuses %s with a message and leaves the box alone', (value) => {
    expect(type(value)).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('cannot be negative'), expect.anything());
  });
});

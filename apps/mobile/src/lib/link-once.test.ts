import { describe, expect, it, vi } from 'vitest';
import { NotSentError } from './errors';
import { linkOnce } from './link-once';

const refusal = (status: number, message: string) => ({ isAxiosError: true, response: { status, data: { error: { message } } } });
const NO_ANSWER = { isAxiosError: true, message: 'Network Error' };
const fails = (error: unknown) => vi.fn().mockRejectedValue(error);

describe('giving a product a barcode', () => {
  it('is done when the server says so, and nothing is read', async () => {
    const codesOf = vi.fn();
    expect(await linkOnce('p1', '8901', { link: async () => ({}), codesOf })).toEqual({ end: 'linked' });
    expect(codesOf).not.toHaveBeenCalled();
  });

  it('is done when the product turns out to have it', async () => {
    const codesOf = async () => ['PEN-1', '8901'];
    expect(await linkOnce('p1', '8901', { link: fails(refusal(409, 'Barcode is already assigned to PEN-1 (Blue pen)')), codesOf })).toEqual({ end: 'linked' });
    expect(await linkOnce('p1', '8901', { link: fails(NO_ANSWER), codesOf })).toEqual({ end: 'linked' });
  });

  it('is refused when another product has it', async () => {
    const link = fails(refusal(409, 'Barcode is already assigned to PEN-1 (Blue pen)'));
    expect(await linkOnce('p2', '8901', { link, codesOf: async () => [] })).toEqual({ end: 'refused', message: 'Barcode is already assigned to PEN-1 (Blue pen)' });
    expect(await linkOnce('p2', '8901', { link, codesOf: fails(NO_ANSWER) })).toMatchObject({ end: 'refused' });
  });

  it('asks nothing more after another refusal, or when nothing was sent', async () => {
    const codesOf = vi.fn();
    expect(await linkOnce('p1', '8901', { link: fails(refusal(403, 'Your role cannot do this.')), codesOf })).toEqual({ end: 'refused', message: 'Your role cannot do this.' });
    expect(await linkOnce('p1', '8901', { link: fails(new NotSentError('You’re offline.')), codesOf })).toEqual({ end: 'refused', message: 'You’re offline.' });
    expect(codesOf).not.toHaveBeenCalled();
  });

  it('is not known when no answer came and the product does not have it, or cannot be read', async () => {
    expect(await linkOnce('p1', '8901', { link: fails(NO_ANSWER), codesOf: async () => ['PEN-1'] })).toMatchObject({ end: 'unknown' });
    expect(await linkOnce('p1', '8901', { link: fails(NO_ANSWER), codesOf: fails(NO_ANSWER) })).toMatchObject({ end: 'unknown' });
  });
});

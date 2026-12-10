import { describe, expect, it } from 'vitest';
import { extractErrorMessage } from './portal-api';

describe('extractErrorMessage', () => {
  it('reads the API error envelope', () => {
    expect(extractErrorMessage({ success: false, error: { code: 'BAD_REQUEST', message: 'This link is not valid.' } }, 'Request failed (400)')).toBe('This link is not valid.');
  });

  it('still reads a top-level message, as one string or a list', () => {
    expect(extractErrorMessage({ message: 'Nope' }, 'x')).toBe('Nope');
    expect(extractErrorMessage({ message: ['a', 'b'] }, 'x')).toBe('a, b');
  });

  it('falls back to the status text when there is nothing to show', () => {
    expect(extractErrorMessage({}, 'Request failed (500)')).toBe('Request failed (500)');
    expect(extractErrorMessage({ error: { message: '  ' } }, 'Request failed (500)')).toBe('Request failed (500)');
    expect(extractErrorMessage(null, 'Request failed (500)')).toBe('Request failed (500)');
  });
});

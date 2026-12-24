import { afterEach, describe, expect, it, vi } from 'vitest';
import { getApiErrorCode, getApiErrorMessage } from './api-error';
import { extractErrorMessage, portalPost } from './portal-api';

afterEach(() => vi.unstubAllGlobals());

describe('a refused request', () => {
  const refusalOf = (status: number, body: string) => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status })));
    return portalPost('/auth/invite/accept', {}).catch((error: unknown) => error);
  };

  it('says why in the words of the server, and by its code', async () => {
    const refused = await refusalOf(409, JSON.stringify({ success: false, error: { code: 'ALREADY_MEMBER', message: 'Already here.' } }));
    expect([getApiErrorMessage(refused, 'x'), getApiErrorCode(refused)]).toEqual(['Already here.', 'ALREADY_MEMBER']);
  });

  it('has no code when the answer has none', async () => {
    const refused = await refusalOf(502, '<html>');
    expect([getApiErrorMessage(refused, 'x'), getApiErrorCode(refused)]).toEqual(['Request failed (502)', undefined]);
  });
});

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

import { describe, expect, it } from 'vitest';
import { describeError, fieldsUnder, NO_SIGNAL_WORDS, NotSentError, otherFields, readableBody, refusalDetails, renameFields, SERVER_FAULT_WORDS, serverWords, SLOW_WORDS } from './errors';

const answer = (status: number, error: Record<string, unknown>, headers: Record<string, unknown> = {}) => ({
  isAxiosError: true,
  message: `Request failed with status code ${status}`,
  response: { status, data: { success: false, error }, headers },
});

describe('describeError', () => {
  it('keeps the server’s sentence and the message of each field', () => {
    const refusal = describeError(
      answer(400, {
        code: 'BAD_REQUEST',
        message: 'Quantity must be positive',
        details: [
          { path: 'items.0.quantity', message: 'Quantity must be positive' },
          { path: 'items[1].rate', message: 'Enter a rate' },
          { path: 'items.0.quantity', message: 'second reason' },
        ],
      }),
    );
    expect(refusal.message).toBe('Quantity must be positive');
    expect(refusal.fields).toEqual({ 'items.0.quantity': 'Quantity must be positive', 'items.1.rate': 'Enter a rate' });
    expect(refusal.code).toBe('BAD_REQUEST');
    expect(refusal.noAnswer).toBe(false);
    expect(fieldsUnder(refusal.fields, 'items.0')).toEqual({ quantity: 'Quantity must be positive' });
    expect(otherFields(refusal.fields, ['items.0.quantity'])).toEqual(['Enter a rate']);
  });

  it('names the fields when the sentence says nothing', () => {
    const refusal = describeError(answer(422, { code: 'MANDATORY_FIELDS_MISSING', message: 'Validation failed', details: [{ path: 'phone', message: 'Phone is required' }] }));
    expect(refusal.message).toBe('Phone is required');
  });

  it('puts a required field the form may not have into the sentence', () => {
    const missing = describeError(
      answer(422, { code: 'MANDATORY_FIELDS_MISSING', message: 'Required fields are missing', details: [{ path: 'brand', message: 'brand is required in Products' }] }),
    );
    expect(missing.message).toBe('Required fields are missing: brand is required in Products');
    const custom = describeError(answer(422, { code: 'CUSTOM_FIELDS_INVALID', message: 'Check these fields.', details: [{ path: 'customFields.colour', message: 'Colour is not a listed value' }] }));
    expect(custom.message).toBe('Check these fields. Colour is not a listed value');
  });

  it('never shows a status code or a library’s words', () => {
    for (const status of [400, 401, 403, 404, 408, 409, 413, 422, 429, 500, 502, 503, 504]) {
      const bare = { isAxiosError: true, message: `Request failed with status code ${status}`, response: { status, data: '<html>bad</html>' } };
      expect(describeError(bare).message).not.toMatch(/status code|\d{3}/);
    }
    expect(describeError(answer(404, { message: 'Cannot GET /api/v1/saves/x' })).message).toBe('Not found. It may have been deleted.');
    expect(describeError(answer(401, { message: 'Unauthorized' })).message).toBe('Your sign-in has ended. Sign in again.');
  });

  it('shows the reference for a fault on the server’s side', () => {
    const refusal = describeError(answer(500, { code: 'INTERNAL_ERROR', message: SERVER_FAULT_WORDS, requestId: 'abc-123' }));
    expect(refusal.message).toBe(`${SERVER_FAULT_WORDS} Reference: abc-123`);
    expect(refusal.reference).toBe('abc-123');
    expect(describeError(answer(400, { message: 'No stock', requestId: 'abc' })).reference).toBeUndefined();
  });

  it('says how long to wait after too many tries', () => {
    expect(describeError(answer(429, { message: 'ThrottlerException: Too Many Requests' }, { 'retry-after': '20' })).message).toBe('Too many tries. Try again in 20 seconds.');
    expect(describeError(answer(429, {})).message).toBe('Too many tries. Wait a moment and try again.');
    expect(describeError(answer(429, { message: 'Too many wrong codes. Ask for a new one.' })).message).toBe('Too many wrong codes. Ask for a new one.');
  });

  it('tells no answer from a slow one', () => {
    expect(describeError({ isAxiosError: true, code: 'ERR_NETWORK', message: 'Network Error' })).toMatchObject({ message: NO_SIGNAL_WORDS, noAnswer: true });
    expect(describeError({ isAxiosError: true, code: 'ECONNABORTED', message: 'timeout of 30000ms exceeded' })).toMatchObject({ message: SLOW_WORDS, noAnswer: true });
  });

  it('keeps the app’s own words and translates a kept library message', () => {
    expect(describeError(new NotSentError('You’re offline. Nothing was sent.')).message).toBe('You’re offline. Nothing was sent.');
    expect(describeError(new Error('Request failed with status code 400'), 'Not saved.').message).toBe('Not saved.');
    expect(describeError(new Error('timeout of 30000ms exceeded')).message).toBe(SLOW_WORDS);
    expect(describeError(new TypeError('Cannot read properties of undefined'), 'Not saved.').message).toBe('Not saved.');
    expect(describeError(null, 'Not saved.').message).toBe('Not saved.');
  });

  it('says a plan refusal in the phone’s own words', () => {
    const refusal = describeError(answer(403, { code: 'FORBIDDEN', message: 'Reports need the Growth plan. Upgrade to use them.', details: { feature: 'reports', plan: 'PRO', requiredPlan: 'PLUS' } }));
    expect(refusal.message).toBe('Reports need the Growth plan. Plans are bought on our website.');
    expect(describeError(answer(403, { code: 'FORBIDDEN', message: 'You may not do this.' })).message).toBe('You may not do this.');
  });

  it('reads the reason of a refused download', () => {
    const data = new TextEncoder().encode(JSON.stringify({ success: false, error: { code: 'FORBIDDEN', message: 'You may not see this bill’s PDF.' } })).buffer;
    expect(describeError({ isAxiosError: true, response: { status: 403, data } }).message).toBe('You may not see this bill’s PDF.');
  });

  it('reads a body that came as bytes or as text, and leaves everything else as it is', () => {
    const body = { success: false, error: { code: 'STEP_UP_REQUIRED', message: 'Confirm it’s you to continue.' } };
    expect(readableBody(new TextEncoder().encode(JSON.stringify(body)).buffer)).toEqual(body);
    expect(readableBody(JSON.stringify(body))).toEqual(body);
    const pdf = new TextEncoder().encode('%PDF-1.7').buffer;
    for (const other of [body, pdf, '{ not json', '<html>', null, undefined]) expect(readableBody(other)).toBe(other);
  });

  it('reads a refusal as bytes that names everybody of a large company', () => {
    const people = Array.from({ length: 2_000 }, (_, at) => ({ employeeId: `e${at}`, name: 'Asha Rao', text: 'The account number of Asha Rao cannot be read. Enter the account again.' }));
    const data = new TextEncoder().encode(JSON.stringify({ success: false, error: { code: 'FILE_NOT_READY', message: '2000 people cannot stand in the file.', details: { people } } })).buffer;
    expect(describeError({ response: { status: 409, data } })).toMatchObject({ code: 'FILE_NOT_READY', message: '2000 people cannot stand in the file.' });
    expect(refusalDetails({ response: { status: 409, data } }).people).toEqual(people);
  });

  it('reads what a refusal says beside its words', () => {
    expect(refusalDetails(answer(400, { message: 'Write why.', details: { field: 'reason' } }))).toEqual({ field: 'reason' });
    for (const error of [answer(400, { details: [{ path: 'name', message: 'Too long' }] }), answer(400, {}), new Error('x'), null]) expect(refusalDetails(error)).toEqual({});
  });

  it('puts server field names into the form’s own', () => {
    expect(renameFields({ 'plants.0.openingStock': 'Too much', phone: 'Bad' }, { 'plants.0.openingStock': 'openingStock' })).toEqual({ openingStock: 'Too much', phone: 'Bad' });
  });

  it('reads the server’s words only when it said something', () => {
    expect(serverWords(answer(503, { message: 'Service Unavailable' }))).toBeUndefined();
    expect(serverWords(answer(400, { message: 'No stock' }))).toBe('No stock');
    expect(serverWords({ message: 'Network Error' })).toBeUndefined();
  });
});

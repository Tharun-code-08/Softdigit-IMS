import { describe, expect, it } from 'vitest';
import { extensionErrorDetails, parseManifestText, recordErrorsFromApi } from './extensions';

const axiosError = (code: string, details: unknown, message = 'refused') => ({ response: { status: 422, data: { success: false, error: { code, message, details } } } });

describe('tenant extension API helpers', () => {
  it('parses manifest text and explains broken JSON', () => {
    expect(parseManifestText('{"id":"x"}')).toEqual({ manifest: { id: 'x' }, error: null });
    expect(parseManifestText('  ').error).toBe('Paste or upload a manifest');
    expect(parseManifestText('{ nope').error).toMatch(/^Not valid JSON/);
  });

  it('reads manifest problems from an EXTENSION_INVALID response', () => {
    const errors = [{ code: 'UNSUPPORTED_ACTION', path: 'screens[0].actions[0].action', message: 'not registered' }];
    expect(extensionErrorDetails(axiosError('EXTENSION_INVALID', { errors, compatibility: [] }, 'The upgrade was refused'))).toEqual({
      errors,
      compatibility: [],
      message: 'The upgrade was refused',
    });
    expect(extensionErrorDetails(axiosError('SOMETHING_ELSE', {}))).toBeNull();
    expect(extensionErrorDetails(new Error('network'))).toBeNull();
  });

  it('maps record errors to fields, first message per field', () => {
    const details = [
      { path: 'data.shift', message: 'Not an available option' },
      { path: 'data.shift', message: 'Shift is required' },
      { path: 'data.temperature_c', message: 'Must be at most 40' },
    ];
    expect(recordErrorsFromApi(axiosError('EXTENSION_RECORD_INVALID', details))).toEqual({ shift: 'Not an available option', temperature_c: 'Must be at most 40' });
    expect(recordErrorsFromApi(axiosError('EXTENSION_INVALID', details))).toBeNull();
  });
});

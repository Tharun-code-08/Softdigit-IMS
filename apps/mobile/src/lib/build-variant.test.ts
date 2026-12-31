import { describe, expect, it } from 'vitest';
import { buildVariant, lacksPracticeServer, showsTestLabel } from './build-variant';

describe('buildVariant', () => {
  it('trusts the installed build’s channel over the settings an update brought', () => {
    expect(buildVariant('test', 'production', false)).toBe('test');
    expect(buildVariant('production', undefined, false)).toBe('production');
  });

  it('falls back to the configured value, then to what kind of run this is', () => {
    expect(buildVariant(null, 'robot', false)).toBe('robot');
    expect(buildVariant('', '', true)).toBe('development');
    expect(buildVariant(undefined, 'something', false)).toBe('unknown');
  });

  it('labels every build that is not the store’s', () => {
    expect(showsTestLabel('production')).toBe(false);
    for (const variant of ['development', 'test', 'robot', 'unknown'] as const) expect(showsTestLabel(variant)).toBe(true);
  });

  it('stops a test build made without a server address', () => {
    expect(lacksPracticeServer('test', undefined)).toBe(true);
    expect(lacksPracticeServer('robot', '  ')).toBe(true);
    expect(lacksPracticeServer('test', 'https://practice.example.test')).toBe(false);
    expect(lacksPracticeServer('production', undefined)).toBe(false);
    expect(lacksPracticeServer('development', undefined)).toBe(false);
  });
});

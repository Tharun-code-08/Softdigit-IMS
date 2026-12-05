import { describe, expect, it } from 'vitest';
import { controlCenterUrl } from './control-center';

describe('controlCenterUrl', () => {
  it('accepts an http(s) address and drops a trailing slash', () => {
    expect(controlCenterUrl('https://admin.example.test/')).toBe('https://admin.example.test');
    expect(controlCenterUrl(' http://localhost:5300 ')).toBe('http://localhost:5300');
  });
  it('ignores a missing or unsafe value', () => {
    expect(controlCenterUrl(undefined)).toBeNull();
    expect(controlCenterUrl('')).toBeNull();
    expect(controlCenterUrl('javascript:alert(1)')).toBeNull();
    expect(controlCenterUrl('not a url')).toBeNull();
  });
});

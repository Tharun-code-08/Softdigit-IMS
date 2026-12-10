import { describe, expect, it } from 'vitest';
import { planDisplayName } from './plan-names';

describe('plan display names', () => {
  it('names the plans by pricing version', () => {
    expect(planDisplayName('PRO', 'legacy')).toBe('Pro');
    expect(planDisplayName('PLUS', 'legacy')).toBe('Plus');
    expect(planDisplayName('PRO', '2027')).toBe('Starter');
    expect(planDisplayName('PLUS', '2027')).toBe('Growth');
    expect(planDisplayName('TRIAL', '2027')).toBe('Trial');
  });
  it('falls back to the legacy names when the version is not known', () => {
    expect(planDisplayName('PRO')).toBe('Pro');
    expect(planDisplayName('PLUS', null)).toBe('Plus');
    expect(planDisplayName('PLUS', 'something-new')).toBe('Plus');
  });
  it('has no name for a plan it does not know', () => {
    expect(planDisplayName('ENTERPRISE', '2027')).toBeNull();
    expect(planDisplayName(null)).toBeNull();
    expect(planDisplayName(undefined)).toBeNull();
  });
});

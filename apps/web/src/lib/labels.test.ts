import { describe, expect, it } from 'vitest';
import { humanizeEnum, labelFor } from './labels';

describe('humanizeEnum', () => {
  it('turns enum values into sentence case', () => {
    expect(humanizeEnum('PARTIALLY_PAID')).toBe('Partially paid');
    expect(humanizeEnum('BANK')).toBe('Bank');
    expect(humanizeEnum('', 'None')).toBe('None');
  });
  it('prefers a known label', () => {
    expect(labelFor({ GOOGLE_DRIVE: 'Google Drive' }, 'GOOGLE_DRIVE')).toBe('Google Drive');
    expect(labelFor({}, 'FIXED_ASSET')).toBe('Fixed asset');
  });
});

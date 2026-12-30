import { describe, expect, it } from 'vitest';
import { PERMISSION_OPTIONS, PERMISSION_TITLES } from './system-roles';

describe('permission titles (B1.4)', () => {
  it('names the credit-limit override permission Credit controller', () => {
    expect(PERMISSION_TITLES['accounting:approve']).toMatch(/^Credit controller/);
  });

  it('only titles permissions that exist', () => {
    for (const perm of Object.keys(PERMISSION_TITLES)) expect(PERMISSION_OPTIONS).toContain(perm);
  });
});

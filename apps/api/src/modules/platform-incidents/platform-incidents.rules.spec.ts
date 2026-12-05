import { canMove } from './platform-incidents.service';

describe('incident status rules', () => {
  it('moves between any active statuses, but not to the same one', () => {
    expect(canMove('INVESTIGATING', 'IDENTIFIED')).toBe(true);
    expect(canMove('MONITORING', 'INVESTIGATING')).toBe(true);
    expect(canMove('IDENTIFIED', 'RESOLVED')).toBe(true);
    expect(canMove('IDENTIFIED', 'IDENTIFIED')).toBe(false);
  });

  it('only reopens a resolved incident as investigating', () => {
    expect(canMove('RESOLVED', 'INVESTIGATING')).toBe(true);
    expect(canMove('RESOLVED', 'MONITORING')).toBe(false);
    expect(canMove('RESOLVED', 'RESOLVED')).toBe(false);
  });
});

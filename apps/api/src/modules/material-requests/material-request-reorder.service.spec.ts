import { dueForReorder } from './material-request-reorder.service';

describe('dueForReorder (B3.3b)', () => {
  it('is due at or below the reorder level, only with a reorder quantity', () => {
    expect(dueForReorder(5, 5, 24)).toBe(true);
    expect(dueForReorder(-2, 5, 24)).toBe(true);
    expect(dueForReorder(6, 5, 24)).toBe(false);
    // A minimum level alone only alerts.
    expect(dueForReorder(0, 5, 0)).toBe(false);
    // No minimum: due once stock runs out.
    expect(dueForReorder(0, 0, 10)).toBe(true);
    expect(dueForReorder(1, 0, 10)).toBe(false);
  });
});

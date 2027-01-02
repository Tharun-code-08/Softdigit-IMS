import { describe, expect, it } from 'vitest';
import { useArrivalStore } from './arrivalStore';

describe('whether the pages of the signed-in app are in front', () => {
  it('holds while one set of them is, whichever of two goes first', () => {
    const { setIn } = useArrivalStore.getState();
    const isIn = () => useArrivalStore.getState().isIn;
    expect(isIn()).toBe(false);
    setIn(true);
    // A link has opened a second one over it, which says so before the first one has gone behind.
    setIn(true);
    setIn(false);
    expect(isIn()).toBe(true);
    setIn(false);
    expect(isIn()).toBe(false);
  });
});

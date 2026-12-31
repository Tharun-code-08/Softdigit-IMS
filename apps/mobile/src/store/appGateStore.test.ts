import { beforeEach, describe, expect, it } from 'vitest';
import { updateRequired, useAppGateStore } from './appGateStore';

const state = () => useAppGateStore.getState();
const check = (minimumVersion: string | null, own: string | null = '1.0.0+4', phoneOff: unknown = []) => state().checked({ minimumVersion, phoneOff }, own);

beforeEach(() => useAppGateStore.setState({ minimumVersion: null, refused: false, phoneOff: [] }));

describe('the update gate', () => {
  it('never blocks while nothing has been said, or no minimum is set', () => {
    expect(updateRequired(state(), '1.0.0+4')).toBe(false);
    check(null);
    expect(updateRequired(state(), '1.0.0+4')).toBe(false);
  });

  it('blocks a build below the minimum and lifts it when the minimum no longer does', () => {
    check('1.1.0');
    expect(updateRequired(state(), '1.0.0+4')).toBe(true);
    check(null);
    expect(updateRequired(state(), '1.0.0+4')).toBe(false);
  });

  it('blocks on a refusal even when the last check named no minimum', () => {
    state().refuse(null);
    expect(updateRequired(state(), '1.0.0+4')).toBe(true);
  });

  it('keeps a refusal while a later check still finds the build too old', () => {
    state().refuse('2.0.0');
    check('2.0.0');
    expect(updateRequired(state(), '1.0.0+4')).toBe(true);
    check('1.0.0');
    expect(updateRequired(state(), '1.0.0+4')).toBe(false);
  });

  it('keeps the sections the public answer switches off', () => {
    check(null, '1.0.0', ['sign-up', 'unknown']);
    expect(state().phoneOff).toEqual(['sign-up']);
  });
});

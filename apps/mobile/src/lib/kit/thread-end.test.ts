import { describe, expect, it } from 'vitest';
import { afterMove, goesDown, OPENED, type ThreadPlace, type ThreadState } from './thread-end';

const INVIEW = 600;
const at = (offset: number, whole = 3000): ThreadPlace => ({ offset, inView: INVIEW, whole });
const moved = (from: ThreadState, ...places: ThreadPlace[]) => places.reduce(afterMove, from);
const TALK = { talk: 'a' };
const isFollowing = (state: ThreadState) => goesDown(state, TALK, TALK);

describe('a conversation that something is added to', () => {
  it('goes down when it has just been opened, and when all of it is in view', () => {
    expect(isFollowing(OPENED)).toBe(true);
    expect(isFollowing(moved(OPENED, at(0, 400)))).toBe(true);
  });

  it('goes down for whoever is at the end, or a line above it', () => {
    expect(isFollowing(moved(OPENED, at(2400)))).toBe(true);
    expect(isFollowing(moved(OPENED, at(2400), at(2350)))).toBe(true);
  });

  it('stays where it is while somebody reads further up, until they are back at the end', () => {
    const reading = moved(OPENED, at(2400), at(1500));
    expect(isFollowing(reading)).toBe(false);
    // A part of the way down is not the end.
    expect(isFollowing(moved(reading, at(1900)))).toBe(false);
    expect(isFollowing(moved(reading, at(1900), at(2400)))).toBe(true);
  });

  it('goes on to the end when more is added while it is on its way there', () => {
    const onItsWay = moved(OPENED, at(200), at(900));
    expect(isFollowing(onItsWay)).toBe(true);
    // Who takes hold of it meanwhile and goes up is not pulled down.
    expect(isFollowing(moved(onItsWay, at(700)))).toBe(false);
  });

  it('is still at the end when that goes out of view by itself, below a long answer or the keyboard', () => {
    const atTheEnd = moved(OPENED, at(2400));
    expect(isFollowing(moved(atTheEnd, at(2400, 4200)))).toBe(true);
    expect(isFollowing(moved(atTheEnd, { ...at(2400), inView: 300 }))).toBe(true);
  });

  it('goes down for what the person has written, and not because it is settled', () => {
    const reading = moved(OPENED, at(2400), at(1500));
    expect(goesDown(reading, TALK, { ...TALK, written: 'q1' })).toBe(true);
    expect(goesDown(reading, { ...TALK, written: 'q1' }, { ...TALK, written: 'q2' })).toBe(true);
    expect(goesDown(reading, { ...TALK, written: 'q1' }, { ...TALK, written: 'q1' })).toBe(false);
    expect(goesDown(reading, { ...TALK, written: 'q1' }, TALK)).toBe(false);
  });

  it('opens another conversation at its end', () => {
    expect(goesDown(moved(OPENED, at(2400), at(1500)), TALK, { talk: 'b' })).toBe(true);
  });
});

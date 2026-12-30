import type { RuleLine } from '../hr-settings/company-rules';
import { faceCheckFrom, faceState, hadPictureAtTap, judgeFace, lastAnswer, levelsOf, refusalStands, voidedBy } from './face-rules';

const day = (text: string) => new Date(`${text}T00:00:00Z`);
const line = (value: string, from: string): RuleLine => ({ key: 'FACE_CHECK', value, validFrom: day(from) });
/** The newest step first. */
const steps = (...kinds: ('AGREED' | 'REFUSED' | 'AGAIN')[]) => kinds.map((kind) => ({ kind }));
const NEW = { confirmedAt: null };
const SEEN = { confirmedAt: day('2026-12-24') };

describe('how somebody stands with the face check', () => {
  it('is asked until a picture is there, also after a yes', () => {
    expect([faceState([], null), faceState(steps('AGREED'), null)]).toEqual(['ASK', 'ASK']);
  });

  it('waits for HR until somebody has confirmed the picture', () => {
    expect([faceState(steps('AGREED'), NEW), faceState(steps('AGREED'), SEEN)]).toEqual(['WAITS_FOR_HR', 'REGISTERED']);
  });

  it('is asked again when HR wants a new picture, until there is one', () => {
    expect([faceState(steps('AGAIN', 'AGREED'), null), faceState(steps('AGREED', 'AGAIN', 'AGREED'), null), faceState(steps('AGAIN', 'AGREED'), NEW)]).toEqual(['AGAIN', 'AGAIN', 'WAITS_FOR_HR']);
  });

  it('a no counts until the next yes, and what HR asked before it is over', () => {
    expect([faceState(steps('REFUSED', 'AGREED'), null), faceState(steps('AGREED', 'REFUSED', 'AGAIN', 'AGREED'), null)]).toEqual(['REFUSED', 'ASK']);
    expect(lastAnswer(steps('AGAIN', 'AGREED', 'REFUSED'))).toEqual({ kind: 'AGREED' });
  });
});

it('a session is from before the last no, or the last word of HR, when that is another step by now', () => {
  const step = (id: string, kind: 'AGREED' | 'REFUSED' | 'AGAIN') => ({ id, kind });
  expect(voidedBy([])).toBeNull();
  expect(voidedBy([step('b', 'AGREED'), step('a', 'AGREED')])).toBeNull();
  expect(voidedBy([step('c', 'AGAIN'), step('b', 'AGREED'), step('a', 'REFUSED')])).toBe('c');
  expect(voidedBy([step('b', 'AGREED'), step('a', 'REFUSED')])).toBe('a');
});

describe('a tap from before HR asked for a new picture', () => {
  const clock = (time: string) => new Date(`2026-12-24T${time}:00Z`);
  const step = (kind: 'AGREED' | 'REFUSED' | 'AGAIN', time: string) => ({ kind, at: clock(time) });
  /** Registered at 08:00; HR asked at 10:00. */
  const asked = [step('AGAIN', '10:00'), step('AGREED', '07:55')];
  const had = (tap: string, steps = asked, registered = ['08:00']) => hadPictureAtTap(steps, registered.map(clock), clock(tap));

  it('had a picture from the registration until HR asked, and not before or after it', () => {
    expect([had('07:59'), had('08:00'), had('09:59'), had('10:00'), had('11:00')]).toEqual([false, true, true, false, false]);
  });

  it('had none between two pictures, or after a no', () => {
    const twice = [step('AGAIN', '14:00'), ...asked];
    expect([had('09:00', twice, ['08:00', '12:00']), had('11:00', twice, ['08:00', '12:00']), had('13:00', twice, ['08:00', '12:00'])]).toEqual([true, false, true]);
    const refused = [step('AGAIN', '14:00'), step('AGREED', '11:00'), step('REFUSED', '10:00'), step('AGREED', '07:55')];
    expect([had('09:00', refused, ['08:00', '12:00']), had('11:30', refused, ['08:00', '12:00'])]).toEqual([true, false]);
  });

  it('is only about a word of HR, and about pictures that there were', () => {
    expect([had('09:00', [step('REFUSED', '10:00'), step('AGREED', '07:55')]), had('09:00', asked, [])]).toEqual([false, false]);
  });
});

it('a refusal stands while its way holds or is still to come, and not once HR has set another one', () => {
  const [before, refused, later] = [{ id: 'a', validFrom: day('2026-12-01') }, { id: 'r', validFrom: day('2026-12-25') }, { id: 'b', validFrom: day('2027-01-10') }];
  const stands = (today: string, ruleId: string | null = 'r', lines = [before, refused, later]) => refusalStands(lines, { ruleId }, day(today));
  expect([stands('2026-12-24'), stands('2026-12-25'), stands('2027-01-09'), stands('2027-01-10')]).toEqual([true, true, true, false]);
  expect([stands('2026-12-26', null), stands('2026-12-26', 'r', [before])]).toEqual([false, false]);
});

describe('from which day the photos are compared', () => {
  const from = (today: string, ...lines: RuleLine[]) => faceCheckFrom(lines, day(today))?.toISOString().slice(0, 10) ?? null;

  it('is none while the company has not chosen it, or only another setting', () => {
    expect([from('2027-01-10'), from('2027-01-10', line('OFF', '2027-01-01')), from('2027-01-10', { ...line('MARK', '2027-01-01'), key: 'NEW_PHONE' })]).toEqual([null, null, null]);
  });

  it('is the first day of the time without a break, whether it marks or holds back', () => {
    const lines = [line('HOLD', '2027-02-01'), line('MARK', '2027-01-05'), line('OFF', '2027-01-03'), line('MARK', '2027-01-01')];
    expect([from('2027-01-02', ...lines), from('2027-01-04', ...lines), from('2027-01-10', ...lines), from('2027-03-01', ...lines)]).toEqual(['2027-01-01', '2027-01-05', '2027-01-05', '2027-01-05']);
  });
});

describe('what a comparison does to a check-in', () => {
  it('nothing for the same face', () => {
    expect([judgeFace('SAME', 'MARK'), judgeFace('SAME', 'HOLD')]).toEqual([null, null]);
  });

  it.each(['DIFFERENT', 'NO_FACE'] as const)('%s is marked, and refused only where the company holds back', (result) => {
    expect(judgeFace(result, 'MARK')).toEqual({ mark: 'FACE_DIFFERENT', refused: false });
    expect(judgeFace(result, 'HOLD')).toEqual({ mark: 'FACE_DIFFERENT', refused: true });
  });

  it('one that nobody could compare counts', () => {
    expect(judgeFace('NOT_CHECKED', 'HOLD')).toEqual({ mark: 'FACE_NOT_CHECKED', refused: false });
  });
});

it('the two levels come from the server, and a value that makes no sense is not taken', () => {
  const read = (values: Record<string, string>) => levelsOf((name) => values[name]);
  expect(read({})).toEqual({ live: 80, alike: 90 });
  expect(read({ HR_FACE_LIVE_LEVEL: '85', HR_FACE_ALIKE_LEVEL: ' 95.5 ' })).toEqual({ live: 85, alike: 95.5 });
  expect(read({ HR_FACE_LIVE_LEVEL: '0', HR_FACE_ALIKE_LEVEL: 'high' })).toEqual({ live: 80, alike: 90 });
});

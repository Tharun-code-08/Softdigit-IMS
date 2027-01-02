import { TurnStopService } from './turn-stop.service';

describe('TurnStopService', () => {
  it('stops a turn while it is answered, also a second time, and not before or after', () => {
    const stops = new TurnStopService();
    expect(stops.stop('t1')).toBe(false);
    const turn = stops.begin('t1', { mayStop: true });
    expect(stops.isRunning('t1')).toBe(true);
    expect(turn.signal.aborted).toBe(false);
    expect([stops.stop('t1'), stops.stop('t1')]).toEqual([true, true]);
    expect(turn.signal.aborted).toBe(true);
    turn.done();
    expect([stops.isRunning('t1'), stops.stop('t1')]).toEqual([false, false]);
  });

  it('leaves every other turn running', () => {
    const stops = new TurnStopService();
    const [one, two] = [stops.begin('t1', { mayStop: true }), stops.begin('t2', { mayStop: true })];
    stops.stop('t1');
    expect([one.signal.aborted, two.signal.aborted]).toEqual([true, false]);
  });

  it('knows of a paper that is being read, and does not stop it', () => {
    const stops = new TurnStopService();
    const paper = stops.begin('t1', { mayStop: false });
    expect([stops.isRunning('t1'), stops.stop('t1'), paper.signal.aborted]).toEqual([true, false, false]);
  });

  it('keeps the newer try of a turn when the older one ends late', () => {
    const stops = new TurnStopService();
    const older = stops.begin('t1', { mayStop: true });
    const newer = stops.begin('t1', { mayStop: true });
    older.done();
    expect(stops.stop('t1')).toBe(true);
    expect([older.signal.aborted, newer.signal.aborted]).toEqual([false, true]);
  });
});

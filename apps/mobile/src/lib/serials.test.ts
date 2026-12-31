import { describe, expect, it } from 'vitest';
import { addSerial, countSerials, serialProblem, serialsNeeded } from './serials';

describe('serial numbers on a line', () => {
  it('adds trimmed serials once, up to the quantity', () => {
    let r = addSerial([], '  SN-1 ', 2);
    expect(r).toEqual({ list: ['SN-1'], problem: null });
    expect(addSerial(r.list, 'SN-1', 2).problem).toBe('SN-1 is already on this line.');
    // Letter case does not make a second serial.
    expect(addSerial(r.list, 'sn-1', 2).problem).toBe('sn-1 is already on this line.');
    expect(serialProblem('Phone', '2', ['SN-1', 'sn-1'])).toBe('Phone: a serial is listed twice.');
    r = addSerial(r.list, 'SN-2', 2);
    expect(r.list).toEqual(['SN-1', 'SN-2']);
    expect(addSerial(r.list, 'SN-3', 2).problem).toMatch(/needs 2 serials/);
    expect(addSerial([], '   ', 2)).toEqual({ list: [], problem: null });
  });

  it('takes only serials in stock when sending goods out', () => {
    const stock = new Set(['A1', 'A2']);
    expect(addSerial([], 'A1', 1, stock).problem).toBeNull();
    expect(addSerial([], 'Z9', 1, stock).problem).toBe('Z9 is not in stock here.');
    // Typed in another case, it is taken as the stock has it.
    expect(addSerial([], 'a2', 1, stock).list).toEqual(['A2']);
    // A list cut short at the server's limit is left to the server.
    expect(addSerial([], 'Z9', 1, new Set(Array.from({ length: 500 }, (_, i) => `S${i}`))).problem).toBeNull();
  });

  it('needs one serial per whole unit', () => {
    expect(serialsNeeded('3')).toBe(3);
    expect(serialsNeeded('1.5')).toBeNull();
    expect(serialProblem('Phone', '2', ['A'])).toBe('Phone: scan 2 serials (1 so far).');
    expect(serialProblem('Phone', '1.5', [])).toMatch(/whole units/);
    expect(serialProblem('Phone', '2', ['A', 'B'])).toBeNull();
  });
});

describe('serials on a stock count', () => {
  it('asks for the missing serials when short and the found ones when over', () => {
    expect(countSerials(5, 3)).toEqual({ quantity: 2, mode: 'out' });
    expect(countSerials(5, 6)).toEqual({ quantity: 1, mode: 'in' });
    expect(countSerials(5, 5)).toBeNull();
    // Hidden system quantity: nothing to name yet.
    expect(countSerials(null, 5)).toBeNull();
  });
});

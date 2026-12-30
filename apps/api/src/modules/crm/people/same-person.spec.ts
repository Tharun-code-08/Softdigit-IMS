import { pointsOf } from './same-person';

describe('what tells that two people are the same', () => {
  it('reads one mobile number in every way it is written', () => {
    for (const phone of ['9000012345', '09000012345', '+91 90000 12345', '90000-12345']) expect(pointsOf({ phone })).toEqual([{ kind: 'PHONE', value: '+919000012345' }]);
  });
  it('never matches by a landline or by junk', () => {
    for (const phone of ['044 2345 6789', '12345', 'call evening', '']) expect(pointsOf({ phone })).toEqual([]);
  });
  it('compares email in small letters', () => {
    expect(pointsOf({ email: ' Ravi@Example.com ' })).toEqual([{ kind: 'EMAIL', value: 'ravi@example.com' }]);
    expect(pointsOf({ email: 'none' })).toEqual([]);
  });
});

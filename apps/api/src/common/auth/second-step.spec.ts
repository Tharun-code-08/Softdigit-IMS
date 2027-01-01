import { secondStepOf } from './second-step';

describe('secondStepOf', () => {
  it.each([
    ['app', { usingBackupCode: false, useApp: true, numberProven: false }],
    ['app', { usingBackupCode: false, useApp: true, numberProven: true }],
    ['backup', { usingBackupCode: true, useApp: false, numberProven: true }],
    ['phone', { usingBackupCode: false, useApp: false, numberProven: false }],
    ['same_phone', { usingBackupCode: false, useApp: false, numberProven: true }],
  ])('says %s for %j', (step, passed) => {
    expect(secondStepOf(passed)).toBe(step);
  });
});

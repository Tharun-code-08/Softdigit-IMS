import type { ConfigService } from '@nestjs/config';
import { askRestoreQuestion, RESTORE_QUESTION_TTL_MS, restoreQuestionTime } from './restore-question';

const withSecret = (secret: string) => ({ getOrThrow: () => secret }) as unknown as ConfigService;
const config = withSecret('unit-test-secret-of-32-characters!');
const NOW = new Date('2027-01-05T10:00:00.123Z');

describe('the question that a restore key signs', () => {
  beforeEach(() => jest.useFakeTimers({ now: NOW }));
  afterEach(() => jest.useRealTimers());

  it('says when it was asked, for five minutes', () => {
    const question = askRestoreQuestion(config, 'use');
    expect(restoreQuestionTime(config, 'use', question)).toEqual(NOW);
    jest.setSystemTime(NOW.getTime() + RESTORE_QUESTION_TTL_MS);
    expect(restoreQuestionTime(config, 'use', question)).toEqual(NOW);
    jest.setSystemTime(NOW.getTime() + RESTORE_QUESTION_TTL_MS + 1);
    expect(restoreQuestionTime(config, 'use', question)).toBeNull();
  });

  it('is another one each time, in letters that Android takes', () => {
    const [one, two] = [askRestoreQuestion(config, 'use'), askRestoreQuestion(config, 'use')];
    expect(one).not.toBe(two);
    expect(one).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it('counts only for its purpose and for what it was asked for', () => {
    const making = askRestoreQuestion(config, 'make', 'session-1');
    expect(restoreQuestionTime(config, 'make', making, 'session-1')).toEqual(NOW);
    expect(restoreQuestionTime(config, 'make', making, 'session-2')).toBeNull();
    expect(restoreQuestionTime(config, 'make', making)).toBeNull();
    expect(restoreQuestionTime(config, 'use', making, 'session-1')).toBeNull();
    expect(restoreQuestionTime(config, 'make', askRestoreQuestion(config, 'use'))).toBeNull();
  });

  it('is ours: no byte of it can be changed, and no other secret makes one', () => {
    const question = askRestoreQuestion(config, 'use');
    const bytes = Buffer.from(question, 'base64url');
    for (let i = 0; i < bytes.length; i += 1) {
      const changed = Buffer.from(bytes);
      changed[i] ^= 1;
      expect(restoreQuestionTime(config, 'use', changed.toString('base64url'))).toBeNull();
    }
    expect(restoreQuestionTime(withSecret('another-secret-of-more-than-32-letters'), 'use', question)).toBeNull();
    for (const other of ['', 'abc', question.slice(4), `${question}AAAA`]) expect(restoreQuestionTime(config, 'use', other)).toBeNull();
  });
});

import type { HttpException } from '@nestjs/common';
import { FaceMemory, SESSION_LIMITS } from './face-memory.service';
import { FakeRedis } from './face.testing';

describe('what is kept about the face check for a short time', () => {
  const asha = { companyId: 'c1', employeeId: 'e1' };
  const tried = (work: Promise<void>) => work.then(() => 'done', (error: HttpException) => [error.getStatus(), error.getResponse()]);

  it('lets a person try five times in ten minutes, and says how long to wait', async () => {
    const redis = new FakeRedis();
    const memory = new FaceMemory(redis.asRedis);
    for (let n = 0; n < 5; n += 1) expect(await tried(memory.count(asha, SESSION_LIMITS))).toBe('done');
    redis.lives.set('hr-face:session-10m:e1', 42);
    expect(await tried(memory.count(asha, SESSION_LIMITS))).toEqual([429, expect.objectContaining({ code: 'TOO_MANY', details: { retryAfterSeconds: 42 } })]);
    expect(await tried(memory.count({ ...asha, employeeId: 'e2' }, SESSION_LIMITS))).toBe('done');
  });

  it('a session is found only by the person who started it', async () => {
    const memory = new FaceMemory(new FakeRedis().asRedis);
    await memory.keepSession('s1', asha, { voidedBy: 'step' });
    expect(await memory.session('s1', asha)).toEqual({ voidedBy: 'step', isDone: false });
    expect(await memory.session('s1', { ...asha, employeeId: 'e2' })).toBeNull();
    expect(await memory.session('s1', { ...asha, companyId: 'c2' })).toBeNull();
    expect(await memory.session('s2', asha)).toBeNull();
  });
});

import type { HrPunch } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type { StorageService } from '../../common/storage/storage.service';
import type { RequestUser } from '../../common/types/request-user';
import type { PrismaService } from '../../prisma/prisma.service';
import type { MeService } from './me.service';
import { drawAgain } from './punch-photo';
import { PunchPhotosService } from './punch-photos.service';

jest.mock('./punch-photo', () => ({ ...jest.requireActual<object>('./punch-photo'), drawAgain: jest.fn() }));

/** Many photos at once, without a database: the rest is tested on a real one, in test/hr-check-in.e2e-spec.ts. */
describe('photos of check-ins that come together', () => {
  const savedKeys = process.env.SECRET_VAULT_KEYS;
  beforeAll(() => { process.env.SECRET_VAULT_KEYS = `t:${Buffer.alloc(32, 1).toString('base64')}`; });
  afterAll(() => {
    if (savedKeys === undefined) delete process.env.SECRET_VAULT_KEYS;
    else process.env.SECRET_VAULT_KEYS = savedKeys;
  });
  afterEach(() => { jest.useRealTimers(); });

  const punches = new Map<string, Pick<HrPunch, 'id' | 'companyId' | 'photo' | 'receivedAt' | 'time'>>();
  const waiting = (companyId = 'c1') => {
    const id = randomUUID();
    punches.set(id, { id, companyId, photo: 'WAITING', receivedAt: new Date(), time: new Date() });
    return id;
  };
  const prisma = {
    employee: { findMany: async () => [] },
    hrPersonCheckInRule: { findMany: async () => [] },
    hrPunch: {
      findFirst: async ({ where: { id } }: { where: { id: string } }) => ({ ...punches.get(id)! }),
      updateMany: async ({ where: { id, photo }, data }: { where: { id: string; photo: string }; data: { photo: 'HERE' } }) => {
        const punch = punches.get(id)!;
        if (punch.photo !== photo) return { count: 0 };
        punch.photo = data.photo;
        return { count: 1 };
      },
    },
    hrPunchPhoto: { create: async ({ data }: { data: object }) => data, update: async () => ({}), deleteMany: async () => ({}) },
    $transaction: async (work: (tx: unknown) => unknown): Promise<unknown> => work(prisma),
  };
  const me = { get: async (user: RequestUser) => ({ companyId: user.companyId, employeeId: 'e1', timeZone: 'Asia/Kolkata' }) } as unknown as MeService;
  const service = (writeBuffer: () => Promise<unknown>) => new PunchPhotosService(prisma as unknown as PrismaService, me, { writeBuffer, deleteObject: async () => undefined } as unknown as StorageService, { isAsked: async () => false } as never);
  const send = (photos: PunchPhotosService, id: string) => photos.receive({ companyId: punches.get(id)!.companyId } as RequestUser, {}, id, Buffer.from('photo'));

  it('are drawn one at a time in the whole server, and once for each check-in', async () => {
    let [now, most] = [0, 0];
    jest.mocked(drawAgain).mockReset().mockImplementation(async (photo) => {
      most = Math.max(most, ++now);
      await new Promise((done) => setTimeout(done, 5));
      now -= 1;
      return photo;
    });
    const photos = service(async () => undefined);
    const [one, ...others] = [waiting(), waiting(), waiting('c2')];
    const answers = await Promise.all([one, one, one, one, one, ...others].map((id) => send(photos, id)));
    expect(answers).toEqual(Array(7).fill({ photo: 'HERE' }));
    expect(most).toBe(1);
    expect(drawAgain).toHaveBeenCalledTimes(3);
  });

  it('do not wait for ever behind one that the store never answers', async () => {
    jest.useFakeTimers();
    jest.mocked(drawAgain).mockReset().mockImplementation(async (photo) => photo);
    const store = jest.fn().mockReturnValueOnce(new Promise(() => undefined)).mockResolvedValue(undefined);
    const photos = service(store);
    const answers: string[] = [];
    const note = async (name: string, id: string) => answers.push(`${name} ${await send(photos, id).then(({ photo }) => photo, (error) => error.getResponse().code)}`);
    void note('first', waiting());
    void note('second', waiting());
    await jest.advanceTimersByTimeAsync(29_999);
    expect(answers).toEqual([]);
    await jest.advanceTimersByTimeAsync(1);
    expect(answers).toEqual(['first PHOTO_NOT_STORED', 'second HERE']);
    expect(jest.getTimerCount()).toBe(0);
  });
});

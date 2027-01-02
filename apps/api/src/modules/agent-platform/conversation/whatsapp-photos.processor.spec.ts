import { DelayedError } from 'bullmq';
import { TenantContext } from '@/common/tenant/tenant-context';
import { DRAFT_REMINDER_JOB, LOOK_AGAIN_MS, PAPER_CLEAN_JOB, PAPER_JOB } from '../assistant/paper-reading.service';
import { TurnStopService } from '../assistant/turn-stop.service';
import { WhatsAppPhotoProcessor } from './whatsapp-photos.processor';

function build() {
  const seen: Array<string | null | undefined> = [];
  const inCompany = jest.fn(async () => void seen.push(TenantContext.get()?.companyId));
  const photos = { companyOf: jest.fn().mockResolvedValue('c-wa'), waitsStill: jest.fn().mockResolvedValue(false), collect: jest.fn(inCompany), giveUp: jest.fn(inCompany) };
  const papers = { waitUntil: jest.fn().mockResolvedValue(null), read: jest.fn(inCompany), clean: jest.fn(inCompany), remind: jest.fn(inCompany), giveUp: jest.fn(inCompany) };
  const metrics = { bullJobDuration: { labels: () => ({ observe: jest.fn() }) } };
  const processor = new WhatsAppPhotoProcessor(photos as never, { record: jest.fn().mockResolvedValue(undefined) } as never, metrics as never, papers as never, new TurnStopService());
  return { processor, photos, papers, seen };
}
const jobOf = (name: string, over: Record<string, unknown> = {}) =>
  ({ name, data: { messageId: 'm1', companyId: 'c-app', attempt: 'a1', keys: ['k1'] }, attemptsMade: 0, opts: { attempts: 2 }, moveToDelayed: jest.fn().mockResolvedValue(undefined), updateData: jest.fn().mockResolvedValue(undefined), ...over }) as never;

describe('the jobs of the reading queue', () => {
  it('run two at a time, as the tills are served by the same process', () => {
    expect(Reflect.getMetadataKeys(WhatsAppPhotoProcessor).map((key) => Reflect.getMetadata(key, WhatsAppPhotoProcessor))).toContainEqual({ concurrency: 2 });
  });

  it('each go to who knows them, as the company they belong to', async () => {
    const h = build();
    for (const name of ['collect', PAPER_JOB, PAPER_CLEAN_JOB, DRAFT_REMINDER_JOB]) await h.processor.process(jobOf(name));
    expect(h.photos.collect).toHaveBeenCalledWith('m1', { mayWait: true });
    for (const run of [h.papers.read, h.papers.clean, h.papers.remind]) expect(run).toHaveBeenCalledTimes(1);
    expect(h.seen).toEqual(['c-wa', 'c-app', 'c-app', 'c-app']);
    // A photo on WhatsApp takes the photos sent with it first, and is asked after that whether it has to wait.
    expect(h.papers.waitUntil).toHaveBeenCalledTimes(3);
    expect(h.photos.waitsStill).not.toHaveBeenCalled();
  });

  it('put a paper off without running it, and without using a try', async () => {
    const h = build();
    const until = new Date('2027-01-04T06:00:05Z');
    h.papers.waitUntil.mockResolvedValue(until);
    const job = jobOf(PAPER_JOB);
    await expect(h.processor.process(job, 'token-1')).rejects.toBeInstanceOf(DelayedError);
    expect((job as { moveToDelayed: jest.Mock }).moveToDelayed).toHaveBeenCalledWith(until.getTime(), 'token-1');
    expect(h.papers.read).not.toHaveBeenCalled();
  });

  it('put a paper off in the same way when its run finds that another question of the person got in first', async () => {
    const h = build();
    const until = new Date('2027-01-04T06:00:05Z');
    h.papers.read.mockResolvedValue(until as never);
    const job = jobOf(PAPER_JOB);
    await expect(h.processor.process(job, 'token-1')).rejects.toBeInstanceOf(DelayedError);
    expect((job as { moveToDelayed: jest.Mock }).moveToDelayed).toHaveBeenCalledWith(until.getTime(), 'token-1');
  });

  it('put the photos of WhatsApp off while another question of the person is open, at most for eleven minutes', async () => {
    const h = build();
    jest.useFakeTimers({ now: new Date('2027-01-04T06:00:00Z'), doNotFake: ['setImmediate', 'nextTick'] });
    try {
      const now = Date.now();
      const first = jobOf('collect');
      h.photos.collect.mockResolvedValueOnce(true as never);
      await expect(h.processor.process(first, 'token-1')).rejects.toBeInstanceOf(DelayedError);
      const { updateData, moveToDelayed } = first as { updateData: jest.Mock; moveToDelayed: jest.Mock };
      expect(updateData).toHaveBeenCalledWith(expect.objectContaining({ messageId: 'm1', waitingSince: now }));
      expect(moveToDelayed).toHaveBeenCalledWith(now + LOOK_AGAIN_MS, 'token-1');

      // Looked at again: it is known before the run begins that it still waits.
      const since = (minutes: number) => jobOf('collect', { data: { messageId: 'm1', waitingSince: now - minutes * 60_000 } });
      h.photos.waitsStill.mockResolvedValue(true);
      await expect(h.processor.process(since(10), 'token-2')).rejects.toBeInstanceOf(DelayedError);
      expect(h.photos.collect).toHaveBeenCalledTimes(1);
      // After that it is a try like any other, and waits no more.
      await expect(h.processor.process(since(11))).resolves.toBeUndefined();
      expect(h.photos.collect).toHaveBeenLastCalledWith('m1', { mayWait: false });
      h.photos.waitsStill.mockResolvedValue(false);
      await expect(h.processor.process(since(1))).resolves.toBeUndefined();
      expect(h.photos.collect).toHaveBeenLastCalledWith('m1', { mayWait: true });
    } finally {
      jest.useRealTimers();
    }
  });

  it('read the photos of a message once at a time: given out again while that goes on, the job waits', async () => {
    const h = build();
    const finish = new Map<unknown, () => void>();
    h.photos.collect.mockImplementation((...[messageId]: unknown[]) => new Promise<undefined>((resolve) => void finish.set(messageId, () => resolve(undefined))));
    const first = h.processor.process(jobOf('collect'));
    const again = jobOf('collect');
    await expect(h.processor.process(again, 'token-2')).rejects.toBeInstanceOf(DelayedError);
    expect((again as { moveToDelayed: jest.Mock }).moveToDelayed).toHaveBeenCalledWith(expect.any(Number), 'token-2');
    // The photos of other messages are read meanwhile.
    const other = h.processor.process(jobOf('collect', { data: { messageId: 'm2' } }));
    await new Promise((resolve) => setImmediate(resolve));
    expect([...finish.keys()]).toEqual(['m1', 'm2']);
    for (const end of finish.values()) end();
    await Promise.all([first, other]);

    // A run that failed is over too.
    h.photos.collect.mockRejectedValueOnce(new Error('down')).mockResolvedValue(undefined);
    await expect(h.processor.process(jobOf('collect'))).rejects.toThrow('down');
    await expect(h.processor.process(jobOf('collect'))).resolves.toBeUndefined();
  });
});

describe('a job that failed', () => {
  const failed = (name: string, over: Record<string, unknown>) => jobOf(name, { attemptsMade: 1, ...over });
  const over = { finishedOn: 1_800_000_000_000 };

  it('is given up when the queue is done with it, also when its server stopped twice with a try left', async () => {
    const h = build();
    await h.processor.onFailed(failed(PAPER_JOB, over), new Error('job stalled more than allowable limit'));
    expect(h.papers.giveUp).toHaveBeenCalledWith({ messageId: 'm1', companyId: 'c-app', attempt: 'a1', keys: ['k1'] });
    expect(h.photos.giveUp).not.toHaveBeenCalled();
    await h.processor.onFailed(failed('collect', over), new Error('down'));
    expect(h.photos.giveUp).toHaveBeenCalledWith('m1');
    expect(h.seen).toEqual(['c-app', 'c-wa']);
  });

  it('is left alone while it is tried again, and nobody is told of a reminder or a clean-up', async () => {
    const h = build();
    for (const name of ['collect', PAPER_JOB]) await h.processor.onFailed(failed(name, {}), new Error('down'));
    for (const name of [PAPER_CLEAN_JOB, DRAFT_REMINDER_JOB]) await h.processor.onFailed(failed(name, over), new Error('down'));
    expect(h.papers.giveUp).not.toHaveBeenCalled();
    expect(h.photos.giveUp).not.toHaveBeenCalled();
  });

  it('does not take the worker down when the person cannot be told', async () => {
    const h = build();
    h.papers.giveUp.mockRejectedValue(new Error('down'));
    await expect(h.processor.onFailed(failed(PAPER_JOB, over), new Error('down'))).resolves.toBeUndefined();
  });
});

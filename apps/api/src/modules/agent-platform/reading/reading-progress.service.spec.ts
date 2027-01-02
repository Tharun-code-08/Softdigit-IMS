import { ReadingProgressService } from './reading-progress.service';

function build() {
  const kept = new Map<string, string>();
  const redis = { set: jest.fn(async (key: string, value: string) => void kept.set(key, value)), get: jest.fn(async (key: string) => kept.get(key) ?? null) };
  return { redis, service: new ReadingProgressService(redis as never) };
}

describe('ReadingProgressService', () => {
  it('keeps what a question is answered from, in words', async () => {
    const { service } = build();
    await service.label('t1', 'Checking purchase orders…', 'question');
    expect(await service.get('t1')).toEqual({ step: 'working', label: 'Checking purchase orders…' });
    await service.label('t1', 'Opening the record…', 'question');
    expect(await service.get('t1')).toEqual({ step: 'working', label: 'Opening the record…' });
    expect(await service.get('t2')).toBeNull();
  });

  it('leaves the steps of a photo as they are, and adds the words once its answer is written', async () => {
    const { service } = build();
    await service.label('t1', 'Reading the photo…', 'photo');
    expect(await service.get('t1')).toBeNull();
    await service.set('t1', { step: 'matching', lines: 14 });
    await service.label('t1', 'Searching products…', 'photo');
    expect(await service.get('t1')).toEqual({ step: 'matching', lines: 14 });
    await service.set('t1', { step: 'answering', lines: 14 });
    await service.label('t1', 'Preparing a draft for you…', 'photo');
    expect(await service.get('t1')).toEqual({ step: 'answering', lines: 14, label: 'Preparing a draft for you…' });
  });

  it('never fails a turn because it could not be noted or read', async () => {
    const { redis, service } = build();
    redis.set.mockRejectedValue(new Error('down'));
    redis.get.mockRejectedValue(new Error('down'));
    await expect(service.label('t1', 'Searching products…', 'question')).resolves.toBeUndefined();
    await expect(service.label('t1', 'Searching products…', 'photo')).resolves.toBeUndefined();
    await expect(service.get('t1')).resolves.toBeNull();
  });
});

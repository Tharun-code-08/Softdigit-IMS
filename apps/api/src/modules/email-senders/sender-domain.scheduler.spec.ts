import 'reflect-metadata';
import { SenderDomainProcessor } from './sender-domain.processor';
import { SenderDomainScheduler } from './sender-domain.scheduler';
import { SENDER_DOMAIN_CHECK_CRON } from './own-domain.constants';

describe('own-domain check job', () => {
  it('registers one repeating job and removes any other left on the queue', async () => {
    const queue = {
      getJobSchedulers: jest.fn().mockResolvedValue([{ key: 'sender-domain-check' }, { key: 'old-one' }]),
      removeJobScheduler: jest.fn(),
      upsertJobScheduler: jest.fn(),
    };
    await new SenderDomainScheduler(queue as any).registerRepeatableJob();
    expect(queue.removeJobScheduler).toHaveBeenCalledTimes(1);
    expect(queue.removeJobScheduler).toHaveBeenCalledWith('old-one');
    expect(queue.upsertJobScheduler).toHaveBeenCalledWith('sender-domain-check', { pattern: SENDER_DOMAIN_CHECK_CRON }, expect.objectContaining({ name: 'check' }));
  });

  it('checks the waiting domains of every workspace each time it runs', async () => {
    const domains = { checkPending: jest.fn().mockResolvedValue({ checked: 2, verified: 1 }) };
    await expect(new SenderDomainProcessor(domains as any).process()).resolves.toEqual({ checked: 2, verified: 1 });
    expect(domains.checkPending).toHaveBeenCalledTimes(1);
  });
});

import { MarketingMailProcessor } from './marketing-mail.processor';
import { MARKETING_MAIL_QUEUE, MARKETING_SEND_RATE_PER_SECOND } from './marketing.constants';

// The keys @nestjs/bullmq stores a processor's queue and worker options under.
const PROCESSOR_METADATA = 'bullmq:processor_metadata';
const WORKER_METADATA = 'bullmq:worker_metadata';

/** Mail plan 3.1: a campaign must never crowd out sign-in codes, so its worker is slow and sends one email at a time. */
describe('MarketingMailProcessor', () => {
  const options = () => Reflect.getMetadata(WORKER_METADATA, MarketingMailProcessor) as { concurrency?: number; limiter?: { max: number; duration: number } };

  it('sends at most 5 emails a second, one at a time', () => {
    expect(MARKETING_SEND_RATE_PER_SECOND).toBe(5);
    expect(options().limiter).toEqual({ max: 5, duration: 1000 });
    expect(options().concurrency).toBe(1);
  });

  it('has its own queue', () => {
    expect(MARKETING_MAIL_QUEUE).toBe('marketing-mail');
    expect(Reflect.getMetadata(PROCESSOR_METADATA, MarketingMailProcessor).name).toBe(MARKETING_MAIL_QUEUE);
  });

  it('runs each job with system access, since a campaign belongs to no workspace, and reports the outcome without throwing', async () => {
    const deliverRecipient = jest.fn().mockResolvedValue('sent');
    const processor = new MarketingMailProcessor({ deliverRecipient } as never);
    await expect(processor.process({ data: { recipientId: 'r1' } } as never)).resolves.toEqual({ outcome: 'sent' });
    expect(deliverRecipient).toHaveBeenCalledWith('r1');
  });
});

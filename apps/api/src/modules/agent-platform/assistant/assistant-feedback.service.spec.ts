import { BadRequestException, ValidationPipe } from '@nestjs/common';
import type { RequestUser } from '@/common/types/request-user';
import { FeedbackDto } from './assistant-feedback.controller';
import { AssistantFeedbackService, FEEDBACK_REASONS, toFeedbackView } from './assistant-feedback.service';

const user = { id: 'u1', companyId: 'c1' } as unknown as RequestUser;

function build() {
  const prisma = {
    message: { findFirst: jest.fn().mockResolvedValue({ id: 'm1', turnId: null, payload: null }) },
    assistantFeedback: { upsert: jest.fn().mockResolvedValue({ value: 'DOWN', reason: 'HARMFUL' }) },
  };
  const drafts = { linkFor: jest.fn().mockResolvedValue('link1') };
  return { prisma, service: new AssistantFeedbackService(prisma as never, drafts as never) };
}

/** The same checks the app's global pipe makes. */
const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, transformOptions: { enableImplicitConversion: true } });
const check = (body: object) => pipe.transform(body, { type: 'body', metatype: FeedbackDto });

describe('AssistantFeedbackService: reporting a reply', () => {
  it('saves a report of a harmful or offensive reply', async () => {
    const h = build();
    await expect(h.service.set(user, 'm1', 'down', 'harmful')).resolves.toEqual({ value: 'down', reason: 'harmful' });
    expect(h.prisma.assistantFeedback.upsert).toHaveBeenCalledWith(expect.objectContaining({ update: { value: 'DOWN', reason: 'HARMFUL' } }));
  });

  it('takes a reason with a thumbs down only', async () => {
    const h = build();
    await expect(h.service.set(user, 'm1', 'up', 'harmful')).rejects.toBeInstanceOf(BadRequestException);
    expect(h.prisma.assistantFeedback.upsert).not.toHaveBeenCalled();
  });

  it('accepts every listed reason and no other', async () => {
    expect(FEEDBACK_REASONS).toContain('harmful');
    for (const reason of FEEDBACK_REASONS) await expect(check({ value: 'down', reason })).resolves.toMatchObject({ reason });
    await expect(check({ value: 'down', reason: 'it was rude' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('shows a saved reason in the words the apps send', () => {
    expect(toFeedbackView({ value: 'DOWN', reason: 'HARMFUL' as never })).toEqual({ value: 'down', reason: 'harmful' });
    expect(toFeedbackView(null)).toBeNull();
  });
});

import { ChatFeedback } from '@prisma/client';
import { FeedbackService, parseFeedback } from './feedback.service';

describe('parseFeedback', () => {
  it('reads pure emoji ratings', () => {
    expect(parseFeedback('👍')).toBe(ChatFeedback.UP);
    expect(parseFeedback('👎')).toBe(ChatFeedback.DOWN);
  });

  it('reads emoji-led messages ("👎 wrong product")', () => {
    expect(parseFeedback('👎 wrong product')).toBe(ChatFeedback.DOWN);
  });

  it('reads plain gratitude as an implicit good rating', () => {
    expect(parseFeedback('thanks')).toBe(ChatFeedback.UP);
    expect(parseFeedback('Thank you')).toBe(ChatFeedback.UP);
  });

  it('leaves ordinary questions alone', () => {
    expect(parseFeedback('what is my stock')).toBeNull();
    expect(parseFeedback('👍 or 👎?')).toBeNull(); // starts mid-sentence, not a rating
    expect(parseFeedback('')).toBeNull();
  });
});

describe('FeedbackService.rate', () => {
  const ratedMessage = { id: 'm-out-1', feedback: null };

  function harness(prismaOverrides?: Partial<Record<string, unknown>>) {
    const prisma = {
      message: {
        findFirst: jest.fn().mockResolvedValue(ratedMessage),
        update: jest.fn().mockResolvedValue(ratedMessage),
      },
      ...prismaOverrides,
    };
    const usage = { recordFeedback: jest.fn().mockResolvedValue(undefined) };
    const metrics = {
      aiReplyFeedback: { labels: () => ({ inc: jest.fn() }) },
      aiTurns: { labels: () => ({ inc: jest.fn() }) },
      aiToolCalls: { labels: () => ({ inc: jest.fn() }) },
      aiCostCents: { labels: () => ({ inc: jest.fn() }) },
    };
    const service = new FeedbackService(prisma as never, usage as never, metrics as never);
    return { prisma, usage, metrics, service };
  }

  it('stores the rating on the latest outbound message and rolls it up to the turn', async () => {
    const h = harness();
    const reply = await h.service.rate('conv-1', '👍');

    expect(h.prisma.message.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ conversationId: 'conv-1' }),
      }),
    );
    expect(h.prisma.message.update).toHaveBeenCalledWith({
      where: { id: 'm-out-1' },
      data: { feedback: ChatFeedback.UP },
    });
    expect(h.usage.recordFeedback).toHaveBeenCalledWith('conv-1', 'up');
    expect(reply.body).toMatch(/thank/i);
  });

  it('answers guidance when there is nothing to rate', async () => {
    const h = harness();
    h.prisma.message.findFirst.mockResolvedValue(null);

    const reply = await h.service.rate('conv-1', '👎');
    expect(h.prisma.message.update).not.toHaveBeenCalled();
    expect(reply.body).toMatch(/nothing to rate/i);
  });

  it('never throws when persistence fails — replies honestly instead', async () => {
    const h = harness();
    h.prisma.message.update.mockRejectedValue(new Error('db down'));

    await expect(h.service.rate('conv-1', '👍')).resolves.toMatchObject({
      body: expect.stringMatching(/could not record/i),
    });
  });
});

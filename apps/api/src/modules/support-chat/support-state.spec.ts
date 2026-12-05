import { ConflictException } from '@nestjs/common';
import { SupportStatus as S, type SupportConversation } from '@prisma/client';
import { assertTransition, canTransition } from './support-state';
import { SUPPORT_PROMPT_VERSION } from './support-prompt';
import { transitionData } from './support-store';

describe('support state machine', () => {
  it('allows the main path and the customer, bot and admin moves', () => {
    expect(canTransition(S.BOT, S.WAITING_HUMAN, 'customer')).toBe(true);
    expect(canTransition(S.BOT, S.WAITING_HUMAN, 'bot')).toBe(true);
    expect(canTransition(S.WAITING_HUMAN, S.HUMAN, 'admin')).toBe(true);
    expect(canTransition(S.HUMAN, S.PENDING_CUSTOMER, 'admin')).toBe(true);
    expect(canTransition(S.PENDING_CUSTOMER, S.HUMAN, 'customer')).toBe(true);
    expect(canTransition(S.PENDING_CUSTOMER, S.RESOLVED, 'admin')).toBe(true);
    expect(canTransition(S.RESOLVED, S.CLOSED, 'system')).toBe(true);
    expect(canTransition(S.RESOLVED, S.BOT, 'customer')).toBe(true);
  });

  it('refuses moves a role may not make', () => {
    // Only an admin hands a chat back to the bot, or takes it.
    expect(canTransition(S.HUMAN, S.BOT, 'customer')).toBe(false);
    expect(canTransition(S.WAITING_HUMAN, S.BOT, 'bot')).toBe(false);
    expect(canTransition(S.BOT, S.HUMAN, 'customer')).toBe(false);
    // Nothing leaves CLOSED; only the sweep closes.
    for (const to of Object.values(S)) expect(canTransition(S.CLOSED, to, 'admin')).toBe(false);
    expect(canTransition(S.RESOLVED, S.CLOSED, 'admin')).toBe(false);
    // The bot never acts outside BOT.
    expect(canTransition(S.HUMAN, S.WAITING_HUMAN, 'bot')).toBe(false);
  });

  it('throws 409 SUPPORT_INVALID_TRANSITION for an illegal move', () => {
    expect(() => assertTransition(S.CLOSED, S.RESOLVED, 'admin')).toThrow(ConflictException);
    try {
      assertTransition(S.CLOSED, S.RESOLVED, 'admin');
    } catch (err) {
      expect((err as ConflictException).getResponse()).toMatchObject({ code: 'SUPPORT_INVALID_TRANSITION' });
    }
  });
});

describe('transitionData', () => {
  const now = new Date('2026-12-05T10:00:00Z');
  const base = { status: S.BOT, pausedMs: 0, pendingSince: null, firstHumanResponseAt: null } as unknown as SupportConversation;
  const cfg = { firstResponseMinutes: 60 };

  it('bumps the version and starts the first-response clock on hand-over', () => {
    const data = transitionData(base, S.WAITING_HUMAN, now, cfg);
    expect(data).toMatchObject({ status: S.WAITING_HUMAN, version: { increment: 1 }, waitingSince: now, overdueNotifiedAt: null });
    expect(data.firstResponseDueAt).toEqual(new Date('2026-12-05T11:00:00Z'));
  });

  it('sets no first-response deadline once a person has replied', () => {
    const data = transitionData({ ...base, status: S.RESOLVED, firstHumanResponseAt: now } as SupportConversation, S.WAITING_HUMAN, now, cfg);
    expect(data.firstResponseDueAt).toBeNull();
  });

  it('adds time spent waiting on the customer to the paused total', () => {
    const conv = { ...base, status: S.PENDING_CUSTOMER, pausedMs: 1_000, pendingSince: new Date(now.getTime() - 60_000) } as SupportConversation;
    expect(transitionData(conv, S.HUMAN, now, cfg)).toMatchObject({ pausedMs: 61_000, pendingSince: null });
  });

  it('clears the assignee on hand-back and stamps resolve and close times', () => {
    expect(transitionData({ ...base, status: S.HUMAN } as SupportConversation, S.BOT, now, cfg)).toMatchObject({ assignee: { disconnect: true }, resolvedAt: null });
    expect(transitionData(base, S.RESOLVED, now, cfg)).toMatchObject({ resolvedAt: now });
    expect(transitionData({ ...base, status: S.RESOLVED } as SupportConversation, S.CLOSED, now, cfg)).toMatchObject({ closedAt: now });
    expect(transitionData({ ...base, status: S.WAITING_HUMAN } as SupportConversation, S.HUMAN, now, cfg)).toMatchObject({ everHuman: true });
  });
});

describe('support prompt version', () => {
  it('fits the usage log column (VarChar 16)', () => {
    expect(SUPPORT_PROMPT_VERSION.length).toBeLessThanOrEqual(16);
  });
});

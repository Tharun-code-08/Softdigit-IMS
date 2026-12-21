import { ConflictException } from '@nestjs/common';
import { SupportPriority, SupportStatus } from '@prisma/client';

/**
 * Support conversation statuses and the moves between them. Every status change goes through `assertTransition`, so an
 * illegal move (resolving a closed chat, the bot answering a chat a person has taken) is refused with 409.
 *
 *   BOT ──────────────┬──> WAITING_HUMAN ──> HUMAN <──> PENDING_CUSTOMER
 *    ^  (take over)   └──────────────────────^  │ (hand back)    │
 *    └──────────────────────────────────────────┘                │
 *   any active ──> RESOLVED ──> CLOSED (after the reopen window)  │
 *   RESOLVED ──(reopen)──> BOT, or WAITING_HUMAN if a person ever handled it
 *
 * - BOT: the bot answers. WAITING_HUMAN: handed over (asked for a person, the bot escalated, or the AI was unavailable);
 *   no bot replies. HUMAN: an admin has it. PENDING_CUSTOMER: the admin replied and waits for the customer.
 * - Hand back to the bot happens only when an admin chooses it.
 */
export type SupportActor = 'customer' | 'bot' | 'admin' | 'system';

const MOVES: Record<SupportStatus, Partial<Record<SupportStatus, SupportActor[]>>> = {
  BOT: { WAITING_HUMAN: ['customer', 'bot', 'system'], HUMAN: ['admin'], RESOLVED: ['customer', 'admin'] },
  WAITING_HUMAN: { HUMAN: ['admin'], BOT: ['admin'], RESOLVED: ['customer', 'admin'] },
  HUMAN: { PENDING_CUSTOMER: ['admin'], BOT: ['admin'], RESOLVED: ['customer', 'admin'], WAITING_HUMAN: ['admin', 'system'] },
  PENDING_CUSTOMER: { HUMAN: ['customer', 'admin'], BOT: ['admin'], RESOLVED: ['customer', 'admin', 'system'] },
  RESOLVED: { BOT: ['customer', 'admin'], WAITING_HUMAN: ['customer', 'admin'], CLOSED: ['system'] },
  CLOSED: {},
};

export const ACTIVE_STATUSES: SupportStatus[] = [SupportStatus.BOT, SupportStatus.WAITING_HUMAN, SupportStatus.HUMAN, SupportStatus.PENDING_CUSTOMER];
/** Statuses where a person, not the bot, owns the conversation. */
export const HUMAN_STATUSES: SupportStatus[] = [SupportStatus.WAITING_HUMAN, SupportStatus.HUMAN, SupportStatus.PENDING_CUSTOMER];

export function canTransition(from: SupportStatus, to: SupportStatus, actor: SupportActor): boolean {
  return Boolean(MOVES[from][to]?.includes(actor));
}

export function assertTransition(from: SupportStatus, to: SupportStatus, actor: SupportActor): void {
  if (!canTransition(from, to, actor)) {
    throw new ConflictException({
      code: 'SUPPORT_INVALID_TRANSITION',
      message: `This conversation is ${label(from)}; it cannot move to ${label(to)} now. Refresh to see its current state.`,
    });
  }
}

export function label(status: SupportStatus): string {
  return status.replace(/_/g, ' ').toLowerCase();
}

/** The priority a repeated failure is raised to: one level up, URGENT stays. Pure, so the sweep's bump is tested. */
export function raisePriority(priority: SupportPriority): SupportPriority {
  switch (priority) {
    case 'LOW':
      return 'NORMAL';
    case 'NORMAL':
      return 'HIGH';
    default:
      return 'URGENT';
  }
}

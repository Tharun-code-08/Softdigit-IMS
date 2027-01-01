import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * The run whose action is being carried out. Whatever writes history reads it, also the writes that follow by
 * themselves, so an automation can never be started again by what it did.
 */
export const automationOrigin = new AsyncLocalStorage<string>();
export const originRunId = (): string | null => automationOrigin.getStore() ?? null;

/** Set while many records are changed at once: that starts no automations, or one click would use up the runs of a day. */
export const unheard = new AsyncLocalStorage<true>();
/** For a new line of history: looked at already, so that no automation hears of it. */
export const heardAlready = (): { autoSeenAt?: Date } => (unheard.getStore() ? { autoSeenAt: new Date() } : {});

import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * The run whose action is being carried out. Whatever writes history reads it, also the writes that follow by
 * themselves, so an automation can never be started again by what it did.
 */
export const automationOrigin = new AsyncLocalStorage<string>();
export const originRunId = (): string | null => automationOrigin.getStore() ?? null;

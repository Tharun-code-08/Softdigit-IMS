/**
 * Asking for the account to be deleted (GET, POST and DELETE /me/account-deletion). The server says
 * what is closed, what is left, what happens and what is kept; the phone shows it as given. Pure
 * rules, tested in account-deletion.test.ts.
 */
import { longDate } from '@/lib/plan-facts';

export type DeletionRequest = { scope: 'LOGIN' | 'WORKSPACE'; requestedAt: string; dueAt: string; cancellable: boolean };

export type DeletionStatus = {
  request: DeletionRequest | null;
  available: boolean;
  unavailableReason: string | null;
  /** Workspaces that are closed with the account, and ones it only leaves. */
  closes: string[];
  leaves: string[];
  stepUpRequired: boolean;
  confirmWord: string;
  waitDays: number;
  whatHappens: string[];
  whatIsKept: string[];
};

const words = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && !!v.trim()) : []);

/** The server's answer, or null when it is not one: then nothing is offered. */
export function toDeletionStatus(raw: unknown): DeletionStatus | null {
  const value = raw as Record<string, unknown> | null | undefined;
  if (!value || typeof value !== 'object' || typeof value.available !== 'boolean') return null;
  const request = value.request as Record<string, unknown> | null | undefined;
  return {
    request: request
      ? {
          scope: request.scope === 'WORKSPACE' ? 'WORKSPACE' : 'LOGIN',
          requestedAt: String(request.requestedAt ?? ''),
          dueAt: String(request.dueAt ?? ''),
          cancellable: request.cancellable === true,
        }
      : null,
    available: value.available,
    unavailableReason: typeof value.unavailableReason === 'string' && value.unavailableReason.trim() ? value.unavailableReason : null,
    closes: words(value.closes),
    leaves: words(value.leaves),
    stepUpRequired: value.stepUpRequired === true,
    confirmWord: typeof value.confirmWord === 'string' && value.confirmWord ? value.confirmWord : 'DELETE',
    waitDays: typeof value.waitDays === 'number' ? value.waitDays : 30,
    whatHappens: words(value.whatHappens),
    whatIsKept: words(value.whatIsKept),
  };
}

/** The typed word allows the button, whatever its case. */
export const confirmTyped = (typed: string, word: string): boolean => typed.trim().toUpperCase() === word.toUpperCase();

export function requestedWords(request: DeletionRequest): string {
  const asked = longDate(request.requestedAt);
  const due = longDate(request.dueAt);
  const what = request.scope === 'WORKSPACE' ? 'Your account and workspace' : 'Your account';
  return [`${what} will be deleted${due ? ` on ${due}` : ''}.`, asked ? `You asked on ${asked}.` : ''].filter(Boolean).join(' ');
}

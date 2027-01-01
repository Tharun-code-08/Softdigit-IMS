import { useMemo } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { describeError } from '@/lib/errors';
import { accountNames, isRoleRefusal, toJournalEntry, toPaymentEntry, type EntryKind, type EntryLine, type EntryView, type PartyKind } from '@/lib/entry-view';

export type EntryState = {
  view: EntryView | null;
  /** Party names on journal lines, by id; a name the person may not read is left out. */
  parties: Record<string, string>;
  loading: boolean;
  /** Why the entry is not shown. */
  error: string | null;
  /** The person's role does not include reading it: asking again will not help. */
  forbidden: boolean;
  retry: () => void;
};

const PATHS: Record<EntryKind, string> = { JOURNAL_ENTRY: '/accounting/journal-entries', PAYMENT_ENTRY: '/accounting/payment-entries' };

const partyName = async (type: PartyKind, id: string): Promise<string> => {
  const record = unwrapData<{ customerName?: string; supplierName?: string }>((await api.get(`/${type === 'CUSTOMER' ? 'customers' : 'suppliers'}/${id}`)).data);
  return (type === 'CUSTOMER' ? record?.customerName : record?.supplierName) ?? '';
};

/** A journal or payment entry with every line, ready to show. */
export function useEntry(kind: EntryKind, id: string | undefined, enabled = true): EntryState {
  const journal = kind === 'JOURNAL_ENTRY';
  const on = enabled && !!id;
  const entry = useQuery({
    queryKey: ['accounting-entry', kind, id],
    enabled: on,
    queryFn: async () => unwrapData<unknown>((await api.get(`${PATHS[kind]}/${id}`)).data),
  });
  const accounts = useQuery({
    queryKey: ['gl-accounts'],
    enabled: on && journal,
    staleTime: 5 * 60_000,
    queryFn: async () => accountNames(unwrapData<unknown>((await api.get('/accounting/accounts')).data)),
  });
  // Names that are refused are left out; a failure to load them at all keeps the lines back.
  const namesRefusal = describeError(accounts.error);
  const accountsRefused = journal && isRoleRefusal(namesRefusal.status, namesRefusal.code);
  const names = accounts.data;
  const view = useMemo(() => {
    if (entry.data === undefined) return null;
    if (!journal) return toPaymentEntry(entry.data);
    return names || accountsRefused ? toJournalEntry(entry.data, names ?? {}) : null;
  }, [entry.data, journal, names, accountsRefused]);

  const wanted = useMemo(() => {
    const seen = new Map<string, NonNullable<EntryLine['party']>>();
    for (const line of view?.lines ?? []) if (line.party) seen.set(line.party.id, line.party);
    return [...seen.values()];
  }, [view]);
  const found = useQueries({
    queries: wanted.map((party) => ({
      queryKey: ['entry-party', party.type, party.id],
      queryFn: () => partyName(party.type, party.id),
      staleTime: 5 * 60_000,
      retry: false,
    })),
  });
  const parties: Record<string, string> = {};
  wanted.forEach((party, index) => {
    const name = found[index]?.data;
    if (name) parties[party.id] = name;
  });

  const failure = entry.error ?? (journal && !accountsRefused ? accounts.error : null);
  const refusal = !view && failure ? describeError(failure, 'Could not load the entry.') : null;
  return {
    view,
    parties,
    loading: on && !view && !refusal && (entry.isFetching || (journal && accounts.isFetching) || entry.isPending),
    error: refusal?.message ?? (on && !view && entry.data !== undefined && (!journal || names) ? 'Could not read the entry.' : null),
    forbidden: isRoleRefusal(refusal?.status, refusal?.code),
    retry: () => {
      void entry.refetch();
      if (journal) void accounts.refetch();
    },
  };
}

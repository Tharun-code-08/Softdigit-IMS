import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useIsFocused } from 'expo-router';
import { useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { api } from '@/api/client';
import { showToast } from '@/components/Toast';
import { useInFront } from '@/hooks/use-in-front';
import { usePagedList } from '@/hooks/use-paged-list';
import { useShopScope } from '@/hooks/use-shop-scope';
import { hasChatNews, tellsChatNews } from '@/lib/crm/chat';
import { crmKeys } from '@/lib/crm/crm-keys';
import type { Chat, ChatCounts, ChatRow, CheckAnswer, CustomerMatch, Deal, DealDetail, Lead, LeadDetail, MyDay, Named, QuickReply, RecordComment, Setup, Task, Template } from '@/lib/crm/types';
import { unwrapData } from '@/lib/envelope';
import { describeError } from '@/lib/errors';
import { haptics } from '@/lib/haptics';
import { hasPermission } from '@/lib/permissions';
import { requestKeyFor, type RequestKey } from '@/lib/request-key';
import { newSaveKey } from '@/lib/save-key';
import { idempotencyHeaders } from '@/lib/save-once';
import { useAuthStore } from '@/store/authStore';

/** What the pages of the CRM read from the server, each only while it is in front (hooks/use-in-front). What somebody does there without a connection too is in use-crm-steps. */

const get = async <T,>(path: string, params?: object) => unwrapData<T>((await api.get(path, params ? { params } : undefined)).data);

/** What this person may do with leads. It only decides what is shown: the server checks every request itself. */
export function useCrmAccess() {
  const user = useAuthStore((s) => s.user);
  const { shops: mine, shopId } = useShopScope();
  return useMemo(() => {
    const can = (right: string) => hasPermission(user, `crm_lead:${right}`);
    const shops: Named[] = mine.map((shop) => ({ id: shop.id, name: shop.shopName }));
    return {
      userId: user?.id ?? '',
      shops,
      /** The shop a new lead goes to unless another is chosen. */
      homeShopId: shopId,
      write: can('write'),
      company: can('company'),
      convert: can('convert'),
    };
  }, [user, mine, shopId]);
}

/** The setup of the company's CRM, as this person may see it. */
export function useCrmSetup() {
  const query = useQuery({ queryKey: crmKeys.setup, queryFn: () => get<Setup>('/crm/setup'), subscribed: useInFront(crmKeys.setup), staleTime: 5 * 60_000 });
  return { ...query, doc: query.data?.document, isHidden: (key: string) => query.data?.hiddenFields?.includes(key) ?? false };
}

export const useMyDay = () => useQuery({ queryKey: crmKeys.myDay, queryFn: () => get<MyDay>('/crm/my-day'), subscribed: useInFront(crmKeys.myDay) });

export const LEAD_VIEWS = [
  { value: 'mine', label: 'Mine' },
  { value: 'today', label: 'Today' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'unassigned', label: 'Unassigned' },
  { value: 'all', label: 'All' },
] as const;
export type LeadView = (typeof LEAD_VIEWS)[number]['value'];

/** A search looks at closed leads too: whoever types a name wants to find it. */
export const useLeads = (view: LeadView, q: string) =>
  usePagedList<Lead>({ queryKey: [...crmKeys.leads, view, q], path: '/crm/leads', params: { view, q, closed: q ? true : undefined }, map: (raw) => raw as Lead, rowId: (row) => row.id });

/** What a list on this phone knows of a lead: for its page while that loads, and without a connection. */
export function useListedLead(id: string): Lead | undefined {
  const client = useQueryClient();
  const day = client.getQueryData<MyDay>(crmKeys.myDay);
  const pages = client.getQueriesData<{ pages: { items: Lead[] }[] }>({ queryKey: crmKeys.leads }).flatMap(([, data]) => data?.pages ?? []);
  return [...(day ? [...day.overdue, ...day.today, ...day.fresh] : []), ...pages.flatMap((page) => page.items)].find((one) => one.id === id);
}

export const useLead = (id: string) => useQuery({ queryKey: crmKeys.lead(id), queryFn: () => get<LeadDetail>(`/crm/leads/${id}`), enabled: !!id, subscribed: useInFront(crmKeys.lead(id)) });

export const useCheckPerson = (asked: { phone?: string; email?: string; shopId: string }, enabled: boolean) =>
  useQuery({ queryKey: crmKeys.check(asked), queryFn: () => get<CheckAnswer>('/crm/leads/check', { ...asked, shopId: asked.shopId || undefined }), enabled, subscribed: useInFront(crmKeys.check(asked)), retry: false });

export const useCustomerMatches = (leadId: string) => useQuery({ queryKey: crmKeys.customers(leadId), queryFn: () => get<CustomerMatch[]>(`/crm/leads/${leadId}/customers`), subscribed: useInFront(crmKeys.customers(leadId)), staleTime: 0 });

export const useDealsOf = (leadId: string, enabled: boolean) => useQuery({ queryKey: crmKeys.dealsOf(leadId), queryFn: () => get<Deal[]>(`/crm/leads/${leadId}/deals`), enabled, subscribed: useInFront(crmKeys.dealsOf(leadId)) });

export const useDeals = ({ stage, q, pipeline, enabled }: { stage: string; q: string; pipeline?: string; enabled: boolean }) =>
  usePagedList<Deal>({ queryKey: [...crmKeys.deals, pipeline ?? '', stage, q], path: '/crm/deals', params: { stage, q, pipeline }, map: (raw) => raw as Deal, rowId: (row) => row.id, enabled });

export const useDeal = (id: string) => useQuery({ queryKey: crmKeys.deal(id), queryFn: () => get<DealDetail>(`/crm/deals/${id}`), enabled: !!id, subscribed: useInFront(crmKeys.deal(id)) });

export type TaskView = 'mine' | 'given' | 'all' | 'done';
export const useTasks = (view: TaskView, of: { leadId?: string; dealId?: string } = {}) =>
  usePagedList<Task>({ queryKey: [...crmKeys.tasks, view, of], path: '/crm/tasks', params: { of: view === 'done' ? 'mine' : view, done: view === 'done' ? true : undefined, ...of }, map: (raw) => raw as Task, rowId: (row) => row.id });

export const useStaff = (shopId: string) => useQuery({ queryKey: crmKeys.staff(shopId), queryFn: () => get<Named[]>(`/crm/shops/${shopId}/staff`), enabled: !!shopId, subscribed: useInFront(crmKeys.staff(shopId)), staleTime: 5 * 60_000 });

export const useComments = (kind: 'leads' | 'deals', id: string) => useQuery({ queryKey: crmKeys.comments(kind, id), queryFn: () => get<RecordComment[]>(`/crm/${kind}/${id}/comments`), subscribed: useInFront(crmKeys.comments(kind, id)) });

/** New messages show up by themselves, gently: only while the page is in front (and the app, which React Query looks after). */
const INBOX_AGAIN_MS = 30_000;
const CHAT_AGAIN_MS = 15_000;
/** By the page alone: `useInFront` goes on while an answer is on its way, and is asked again only when the page is drawn again. */
const usePolling = (every: number) => (useIsFocused() ? every : (false as const));

/** The clock asks for the counts alone. The pages of the list, which can be many, are read again once the counts say that something is new. */
export function useChats(view: 'all' | 'mine' | 'unassigned', q: string, enabled: boolean) {
  const client = useQueryClient();
  const clock = usePolling(INBOX_AGAIN_MS);
  const counts = useQuery({
    queryKey: crmKeys.chatCounts,
    enabled,
    subscribed: useInFront(crmKeys.chatCounts),
    refetchInterval: clock,
    // The page is drawn again with every answer, also with the same counts: its rows say how long ago something was written.
    notifyOnChangeProps: 'all',
    queryFn: async () => {
      const now = await get<ChatCounts>('/crm/inbox/summary');
      if (hasChatNews(client.getQueryData<ChatCounts>(crmKeys.chatCounts), now)) void client.invalidateQueries({ queryKey: crmKeys.chats });
      return now;
    },
  });
  const queryKey = [...crmKeys.chats, view, q];
  // The counts tell of something new once. A list that could not be read then is tried again by the clock.
  const again = tellsChatNews(counts.data) && client.getQueryState(queryKey)?.status !== 'error' ? false : clock;
  const list = usePagedList<ChatRow>({ queryKey, path: '/crm/inbox', params: { view, q }, pageSize: 30, map: (raw) => raw as ChatRow, rowId: (row) => row.id, enabled, refetchInterval: again });
  // The spinner is for a pull, not for what the list does by itself every half minute.
  const [pulled, setPulled] = useState(false);
  useEffect(() => {
    if (!list.refreshing) setPulled(false);
  }, [list.refreshing]);
  const refresh = () => {
    setPulled(true);
    list.refresh();
  };
  return { list: { ...list, refreshing: pulled && list.refreshing, refresh }, counts };
}
export const useChat = (id: string) => useQuery({ queryKey: crmKeys.chat(id), queryFn: () => get<Chat>(`/crm/inbox/${id}`), enabled: !!id, subscribed: useInFront(crmKeys.chat(id)), refetchInterval: usePolling(CHAT_AGAIN_MS),
  // Behind another page for so long that it has left the memory: it stays on the page until it is read again, and with it the answer that somebody has begun.
  placeholderData: (before, query) => (query?.queryKey[2] === id ? before : undefined) });
export const useQuickReplies = (enabled: boolean) => useQuery({ queryKey: crmKeys.quickReplies, queryFn: () => get<QuickReply[]>('/crm/inbox/quick-replies'), enabled, subscribed: useInFront(crmKeys.quickReplies), staleTime: 60_000 });
export const useTemplates = (enabled: boolean) => useQuery({ queryKey: crmKeys.templates, queryFn: () => get<Template[]>('/crm/templates'), enabled, subscribed: useInFront(crmKeys.templates), staleTime: 60_000 });

type Request = { method?: 'post' | 'patch'; path: string; body?: Record<string, unknown> };
/**
 * One thing that is done with the server there and then, such as moving a deal: its answer decides what comes next. Pressed
 * again after a lost answer it goes with the same key, so it is done once. `problem` has the words of a refusal. `also`: what is read
 * again beside the CRM, as it changes with it.
 */
export function useCrmAction() {
  const client = useQueryClient();
  const sent = useRef<RequestKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const run = useCallback(async <T,>({ method = 'post', path, body }: Request, { onDone, onRefused, also = [] }: { onDone?: (answer: T) => void; onRefused?: (error: unknown) => void; also?: readonly QueryKey[] } = {}): Promise<boolean> => {
    sent.current = requestKeyFor(sent.current, { method, path, body }, newSaveKey);
    setBusy(true);
    setProblem(null);
    try {
      const answer = unwrapData<T>((await api.request({ method, url: path, data: body ?? {}, headers: idempotencyHeaders(sent.current.key) })).data);
      sent.current = null;
      onDone?.(answer);
      for (const queryKey of [crmKeys.all, ...also]) void client.invalidateQueries({ queryKey });
      return true;
    } catch (error) {
      haptics.warning();
      setProblem(describeError(error, 'Could not save. Try again.').message);
      onRefused?.(error);
      return false;
    } finally {
      setBusy(false);
    }
  }, [client]);
  return { run, busy, problem, setProblem };
}

/** For a button without a form of its own: the refusal is a message on the screen. */
export const tellProblem = (error: unknown) => showToast(describeError(error, 'Could not save. Try again.').message, 'error', 4000);

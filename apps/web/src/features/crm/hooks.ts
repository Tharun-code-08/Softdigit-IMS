import { keepPreviousData, useMutation, useQueries, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { fetchAllProducts } from '@/hooks/use-products';
import { apiData } from '@/lib/api-data';
import { getApiErrorCode } from '@/lib/api-error';
import { useAuthStore } from '@/store/authStore';
import type {
  Agreed, Automation, AutomationChoices, AutomationPreview, AutomationRun, BatchResult, BinOf, BinRow, BoardColumn, CallOutcome, CheckAnswer, ColumnMap, CustomerMatch, Dashboard, Duplicate, DuplicatesOf, Deal, DealBoard, DealDetail, DealFilters, DealInput, DealMove, DealRole, GivenAway, ImportBatch, ImportCheck, ImportChoices, ImportKind, ImportResult, Lead,
  LeadChanges, LeadDetail, LeadFilters, LeadQuotation, ManyDeals, ManyLeads, MyDay, Named, NewLead, OrganisationDetail, OrganisationInput, OrganisationRow, Page, Permission, PersonDetail, PersonInput, PersonRow, ReadFile, Setup, SetupChanges, SetupVersion, Summary, VerifyResult,
} from './types';

/** Not `crm`: that is the customer groups' (hooks/use-crm.ts), which refreshes and patches everything under it. */
const ROOT = 'crm-leads';
type Key = readonly unknown[];

const tenantOf = (user: { id: string; companyId?: string | null } | null) => user?.companyId ?? user?.id ?? 'anon';
export function useCrmKey(): (...parts: Key) => Key {
  const tenant = useAuthStore((s) => tenantOf(s.user));
  return (...parts) => [ROOT, tenant, ...parts];
}

const get = async <T,>(url: string, params?: object) => apiData<T>(await api.get(url, params ? { params } : undefined));
const post = async <T,>(url: string, body?: object) => apiData<T>(await api.post(url, body));
const patch = async <T,>(url: string, body: object) => apiData<T>(await api.patch(url, body));
const remove = async <T,>(url: string, params?: object) => apiData<T>(await api.delete(url, params ? { params } : undefined));

const statusOf = (error: unknown) => (error as { response?: { status?: number } } | null)?.response?.status;
export const isNotFound = (error: unknown) => statusOf(error) === 404;

/** Where the server is reached from outside: what it was told, else where this app asks. */
export const outsideAddress = (base: string | null, path: string) => `${base ?? new URL(api.defaults.baseURL ?? '/', window.location.origin).origin}${path}`;

/** The filters as the API names them. */
export function filterParams({ quick, closed, verify, ...rest }: LeadFilters): Record<string, string> {
  const params = { view: quick, ...rest, closed: closed ? 'true' : undefined, verify: verify ? 'true' : undefined };
  return Object.fromEntries(Object.entries(params).filter((entry): entry is [string, string] => Boolean(entry[1])));
}

// ── reading ─────────────────────────────────────────────────────────────────

export function useSetup() {
  const key = useCrmKey();
  return useQuery({ queryKey: key('setup'), queryFn: () => get<Setup>('/crm/setup'), staleTime: 60_000 });
}

export function useLeads(filters: LeadFilters, page: number, enabled = true) {
  const key = useCrmKey();
  const params = { ...filterParams(filters), page, limit: 25 };
  return useQuery({ queryKey: key('list', params), queryFn: () => get<Page<Lead>>('/crm/leads', params), placeholderData: keepPreviousData, enabled });
}

export function useBoard(filters: LeadFilters, enabled = true) {
  const key = useCrmKey();
  const params = filterParams(filters);
  return useQuery({ queryKey: key('board', params), queryFn: () => get<BoardColumn[]>('/crm/leads/board', params), placeholderData: keepPreviousData, enabled });
}

export function useSummary() {
  const key = useCrmKey();
  return useQuery({ queryKey: key('summary'), queryFn: () => get<Summary>('/crm/leads/summary') });
}

export function useLead(id: string) {
  const key = useCrmKey();
  // A lead that is gone, or no longer this person's, does not come back by asking again.
  return useQuery({ queryKey: key('lead', id), queryFn: () => get<LeadDetail>(`/crm/leads/${id}`), enabled: Boolean(id), retry: (failed, error) => !isNotFound(error) && failed < 1 });
}

/** Whether somebody is known already. `shopId` null looks in the company's own list. */
export function useCheckPerson(typed: { phone: string; email: string; shopId: string | null }, enabled: boolean) {
  const key = useCrmKey();
  const params = { ...(typed.phone ? { phone: typed.phone } : {}), ...(typed.email ? { email: typed.email } : {}), ...(typed.shopId ? { shopId: typed.shopId } : {}) };
  return useQuery({ queryKey: key('check', params), queryFn: () => get<CheckAnswer>('/crm/leads/check', params), enabled, staleTime: 10_000 });
}

/** Who of a shop can be given a task, come to a meeting or be named in a comment. */
export function useStaff(shopId: string | null, enabled = true) {
  const key = useCrmKey();
  return useQuery({ queryKey: key('staff', shopId), queryFn: () => get<Named[]>(`/crm/shops/${shopId}/staff`), staleTime: 60_000, enabled: enabled && shopId !== null });
}

/** What the price lists ask for these products, for this person. Asked by sending a list, but it changes nothing. */
export function useDealPrices(of: { shopId: string; contactId: string; items: { productId: string; quantity: number }[] }) {
  const key = useCrmKey();
  return useQuery({ queryKey: key('deal-prices', of), queryFn: () => post<{ productId: string; quantity: number; listPrice: number | null }[]>('/crm/deals/prices', of), enabled: of.items.length > 0, staleTime: 60_000, placeholderData: keepPreviousData });
}

export function useMyDay() {
  const key = useCrmKey();
  return useQuery({ queryKey: key('my-day'), queryFn: () => get<MyDay>('/crm/my-day') });
}

export function useDashboard(enabled = true) {
  const key = useCrmKey();
  return useQuery({ queryKey: key('dashboard'), queryFn: () => get<Dashboard>('/crm/dashboard'), enabled });
}

export function usePeople(q: string, page: number, enabled = true) {
  const key = useCrmKey();
  const params = { ...(q ? { q } : {}), page, limit: 25 };
  return useQuery({ queryKey: key('people', params), queryFn: () => get<Page<PersonRow>>('/crm/people', params), placeholderData: keepPreviousData, enabled });
}

export function useOrganisations(q: string, page: number, enabled = true) {
  const key = useCrmKey();
  const params = { ...(q ? { q } : {}), page, limit: 25 };
  return useQuery({ queryKey: key('organisations', params), queryFn: () => get<Page<OrganisationRow>>('/crm/organisations', params), placeholderData: keepPreviousData, enabled });
}

export function usePerson(id: string) {
  const key = useCrmKey();
  return useQuery({ queryKey: key('person', id), queryFn: () => get<PersonDetail>(`/crm/people/${id}`), retry: (failed, error) => !isNotFound(error) && failed < 1 });
}

export function useOrganisation(id: string) {
  const key = useCrmKey();
  return useQuery({ queryKey: key('organisation', id), queryFn: () => get<OrganisationDetail>(`/crm/organisations/${id}`), retry: (failed, error) => !isNotFound(error) && failed < 1 });
}

export function useDuplicates(of: DuplicatesOf) {
  const key = useCrmKey();
  return useQuery({ queryKey: key('duplicates', of), queryFn: () => get<Duplicate[]>('/crm/duplicates', { of }) });
}

/** Everybody who can be given leads in these shops, each person once. */
export function useShopPeople(shopIds: string[], enabled = true) {
  const key = useCrmKey();
  return useQueries({
    queries: shopIds.map((shopId) => ({ queryKey: key('shop-people', shopId), queryFn: () => get<Named[]>(`/crm/shops/${shopId}/people`), staleTime: 60_000, enabled })),
    combine: (answers) => ({
      people: [...new Map(answers.flatMap((one) => one.data ?? []).map((person) => [person.id, person])).values()].sort((a, b) => a.name.localeCompare(b.name)),
      loading: answers.some((one) => one.isLoading),
      failed: answers.find((one) => one.isError)?.error ?? null,
    }),
  });
}

export function useCustomerMatches(leadId: string, enabled: boolean) {
  const key = useCrmKey();
  return useQuery({ queryKey: key('matches', leadId), queryFn: () => get<CustomerMatch[]>(`/crm/leads/${leadId}/customers`), enabled, staleTime: 0 });
}

export function useLeadQuotations(leadId: string) {
  const key = useCrmKey();
  return useQuery({ queryKey: key('quotations', leadId), queryFn: () => get<LeadQuotation[]>(`/crm/leads/${leadId}/quotations`) });
}

/** The shop's products for a quotation; a template is left out, because one of its variants is sold. */
export function useSellableProducts(shopId: string, enabled: boolean) {
  const key = useCrmKey();
  return useQuery({ queryKey: key('products', shopId), queryFn: async () => (await fetchAllProducts({ shopId, isActive: true })).filter((one) => !one.isTemplate), enabled, staleTime: 5 * 60_000 });
}

export function useDeals({ closed, ...filters }: DealFilters, page: number, enabled = true) {
  const key = useCrmKey();
  const params = { ...filters, closed: closed ? 'true' : undefined, page, limit: 25 };
  return useQuery({ queryKey: key('deals', params), queryFn: () => get<Page<Deal>>('/crm/deals', params), placeholderData: keepPreviousData, enabled });
}

export function useDealBoard({ q, ownerId, shopId, pipeline }: DealFilters, enabled = true) {
  const key = useCrmKey();
  const params = { q, ownerId, shopId, pipeline };
  return useQuery({ queryKey: key('deal-board', params), queryFn: () => get<DealBoard>('/crm/deals/board', params), placeholderData: keepPreviousData, enabled });
}

export function useDeal(id: string) {
  const key = useCrmKey();
  return useQuery({ queryKey: key('deal', id), queryFn: () => get<DealDetail>(`/crm/deals/${id}`), retry: (count, error) => !isNotFound(error) && count < 2 });
}

export function useLeadDeals(leadId: string) {
  const key = useCrmKey();
  return useQuery({ queryKey: key('lead-deals', leadId), queryFn: () => get<Deal[]>(`/crm/leads/${leadId}/deals`) });
}

export function useBin(of: BinOf, page: number) {
  const key = useCrmKey();
  const params = { of, page, limit: 25 };
  return useQuery({ queryKey: key('bin', params), queryFn: () => get<Page<BinRow>>('/crm/bin', params), placeholderData: keepPreviousData });
}

/** The ids of all that fit, page by page, up to `most`. */
async function allIds(url: string, params: object, most: number): Promise<string[]> {
  const ids: string[] = [];
  for (let page = 1; ids.length < most; page += 1) {
    const answer = await get<Page<{ id: string }>>(url, { ...params, page, limit: 100 });
    ids.push(...answer.items.map((one) => one.id));
    if (answer.items.length === 0 || ids.length >= answer.total) break;
  }
  return [...new Set(ids)].slice(0, most);
}
export const readLeadIds = (filters: LeadFilters, most: number) => allIds('/crm/leads', filterParams(filters), most);
export const readDealIds = ({ closed, ...filters }: DealFilters, most: number) => allIds('/crm/deals', { ...filters, closed: closed ? 'true' : undefined }, most);

export function useImports() {
  const key = useCrmKey();
  return useQuery({ queryKey: key('imports'), queryFn: () => get<ImportBatch[]>('/crm/imports') });
}

// ── writing ─────────────────────────────────────────────────────────────────

export const isGivenAway = (answer: unknown): answer is GivenAway => (answer as GivenAway | null)?.givenAway === true;
const isLead = (answer: unknown): answer is LeadDetail => Array.isArray((answer as LeadDetail | null)?.timeline);

/** What work on leads does not change. */
const STEADY: ReadonlySet<unknown> = new Set(['setup', 'shop-people', 'staff', 'products']);

/** Puts a saved lead in place, and asks again for the lists that count it. A lead given away is not asked for again: it would be refused. */
function settle(qc: QueryClient, key: (...parts: Key) => Key, answer: unknown) {
  if (isLead(answer)) qc.setQueryData(key('lead', answer.id), answer);
  const known = isLead(answer) || isGivenAway(answer) ? answer.id : null;
  // A page of it that was opened before must not come back with Back.
  if (isGivenAway(answer)) void qc.invalidateQueries({ queryKey: key('lead', answer.id), refetchType: 'none' });
  void qc.invalidateQueries({ queryKey: key(), predicate: ({ queryKey }) => !STEADY.has(queryKey[2]) && !(queryKey[2] === 'lead' && queryKey[3] === known) });
}

export function useWrite<I, O>(send: (input: I) => Promise<O>, alsoStale: string[] = []) {
  const qc = useQueryClient();
  const key = useCrmKey();
  return useMutation({
    mutationFn: send,
    onSuccess: (answer) => {
      settle(qc, key, answer);
      for (const other of alsoStale) void qc.invalidateQueries({ queryKey: [other] });
    },
    // Somebody else was first, or the lead is gone: what is on the screen is old.
    onError: (error) => {
      if (getApiErrorCode(error) !== 'CUSTOMER_EXISTS' && [404, 409].includes(statusOf(error) ?? 0)) void qc.invalidateQueries({ queryKey: key() });
    },
  });
}

export const useCreateDeal = (leadId: string) => useWrite((deal: DealInput) => post<DealDetail>(`/crm/leads/${leadId}/deals`, deal));
export const useChangeDeal = (id: string) => useWrite((changes: DealInput) => patch<DealDetail>(`/crm/deals/${id}`, changes));
export const useMoveDeal = () => useWrite(({ id, ...to }: DealMove) => post<DealDetail>(`/crm/deals/${id}/stage`, to));
export const useGiveDeal = () => useWrite(({ id, ownerId }: { id: string; ownerId: string | null }) => post<DealDetail | GivenAway>(`/crm/deals/${id}/owner`, { ownerId }));
/** What a person has to say in a deal; null takes them off it. */
export const useSetDealPerson = (id: string) => useWrite(async ({ contactId, role }: { contactId: string; role: DealRole | null }) => (role ? apiData<DealDetail>(await api.put(`/crm/deals/${id}/contacts/${contactId}`, { role })) : remove<DealDetail>(`/crm/deals/${id}/contacts/${contactId}`)));
export const useQuoteDeal = (id: string) => useWrite(() => post<{ id: string; number: string; total: string | null }>(`/crm/deals/${id}/quotations`, {}), ['sales-quotations']);
export const useSendDealQuotation = (id: string) =>
  useWrite((quotationId: string) => post<{ id: string; status: string; emailDelivery: { to: string } | null; whatsappDelivery?: { to: string } | null }>(`/crm/deals/${id}/quotations/${quotationId}/send`), ['sales-quotations']);
export const useCreateLead = () => useWrite((lead: NewLead) => post<LeadDetail | GivenAway>('/crm/leads', lead));
export const useUpdateLead = (id: string) => useWrite((changes: LeadChanges) => patch<LeadDetail>(`/crm/leads/${id}`, changes));
export const useGiveLead = () => useWrite(({ id, ownerId }: { id: string; ownerId: string | null }) => post<LeadDetail | GivenAway>(`/crm/leads/${id}/owner`, { ownerId }));
export const useGiveShop = (id: string) => useWrite((shopId: string) => post<LeadDetail>(`/crm/leads/${id}/shop`, { shopId }));
export const useMoveLead = () => useWrite(({ id, ...to }: { id: string; statusKey: string; reason?: string }) => post<LeadDetail>(`/crm/leads/${id}/status`, to));
export const useLabelLead = (id: string) => useWrite((change: { label: string; off?: boolean }) => post<LeadDetail>(`/crm/leads/${id}/labels`, change));
export const useManyLeads = () => useWrite((many: ManyLeads) => post<BatchResult>('/crm/leads/batch', many));
export const useManyDeals = () => useWrite((many: ManyDeals) => post<BatchResult>('/crm/deals/batch', many));
/** A deleted lead is gone for its page as one that was given away: it is not asked for again. */
export const useDeleteLead = () => useWrite(async ({ id, withDeals }: { id: string; withDeals: boolean }): Promise<GivenAway> => { await remove(`/crm/leads/${id}`, withDeals ? { withDeals: 'true' } : undefined); return { id, givenAway: true }; });
export const useDeleteDeal = () => useWrite((id: string) => remove<{ id: string }>(`/crm/deals/${id}`));
export const useRestore = () => useWrite(({ of, ids }: { of: BinOf; ids: string[] }) => post<BatchResult>(`/crm/${of}/batch`, { ids, action: 'restore' }));
export const useUndo = (id: string) => useWrite(() => post<LeadDetail>(`/crm/leads/${id}/undo`));
export const useTakeBack = (id: string) => useWrite((eventId: string) => post<LeadDetail | GivenAway>(`/crm/leads/${id}/history/${eventId}/undo`));
export const useSetPermission = (id: string) => useWrite((said: { agreed: Agreed[]; given: boolean; proof?: string }) => post<Permission[]>(`/crm/leads/${id}/permissions`, said));
export const useRecordCall = (id: string) => useWrite((call: { outcome: CallOutcome; note?: string; followUpAt?: string }) => post<LeadDetail>(`/crm/leads/${id}/calls`, call));
export const useVerifyLead = (id: string) => useWrite((call: { result: VerifyResult; followUpAt?: string }) => post<LeadDetail>(`/crm/leads/${id}/verify`, call));
export const useWriteNote = (id: string) => useWrite((note: string) => post<LeadDetail>(`/crm/leads/${id}/notes`, { note }));
export const usePlanFollowUp = (id: string) => useWrite((plan: { dueAt: string; note?: string }) => post<LeadDetail>(`/crm/leads/${id}/follow-ups`, plan));
export const useChangeFollowUp = () => useWrite(({ id, ...change }: { id: string; dueAt?: string; done?: boolean }) => patch<LeadDetail>(`/crm/follow-ups/${id}`, change));
export const useAddPerson = () => useWrite((person: PersonInput & { name: string; shopId: string }) => post<{ id: string }>('/crm/people', person));
export const useChangePerson = (id: string) => useWrite((changes: PersonInput) => patch<{ id: string }>(`/crm/people/${id}`, changes));
export const useAddOrganisation = () => useWrite((company: OrganisationInput & { name: string; shopId: string }) => post<{ id: string }>('/crm/organisations', company));
export const useChangeOrganisation = (id: string) => useWrite((changes: OrganisationInput) => patch<{ id: string }>(`/crm/organisations/${id}`, changes));
export const useMergeOrganisations = () => useWrite((two: { keepId: string; otherId: string }) => post<{ id: string }>('/crm/organisations/merge', two));
export const useNotSame = () => useWrite((two: { of: DuplicatesOf; aId: string; bId: string }) => post<{ ok: boolean }>('/crm/duplicates/not-same', two));
export const useMergeLeads = () => useWrite((two: { keepId: string; otherId: string }) => post<{ id: string }>('/crm/leads/merge', two));
export const useMergeDeals = () => useWrite((two: { keepId: string; otherId: string }) => post<{ id: string }>('/crm/deals/merge', two));
export const useMergePeople = () => useWrite((two: { keepId: string; otherId: string }) => post<{ id: string }>('/crm/people/merge', two));
export const useConvertLead = (id: string) => useWrite((customer: { customerId?: string; customerName?: string; gstin?: string }) => post<LeadDetail>(`/crm/leads/${id}/convert`, customer), ['customers']);
export type QuotationInput = { validUntil?: string; remarks?: string; idempotencyKey: string; items: { productId: string; quantity: number; uom?: string; unitPrice: number }[] };
export const useCreateQuotation = (id: string) => useWrite((quotation: QuotationInput) => post<{ id: string; quoteNumber: string }>(`/crm/leads/${id}/quotations`, quotation), ['sales-quotations']);
export const useSendQuotation = (id: string) =>
  useWrite((quotationId: string) => post<{ id: string; status: string; emailDelivery: { to: string } | null; whatsappDelivery?: { to: string } | null }>(`/crm/leads/${id}/quotations/${quotationId}/send`), ['sales-quotations']);

export function useChangeSetup() {
  const qc = useQueryClient();
  const key = useCrmKey();
  return useMutation({
    mutationFn: (change: { version: number; changes: SetupChanges }) => patch<Omit<Setup, 'mayChange'>>('/crm/setup', change),
    // The answer does not say what this person may change, so the setup is read again. After a refusal the page itself
    // asks for it, because the new version would throw away what is typed.
    onSuccess: () => qc.invalidateQueries({ queryKey: key() }),
  });
}

/** Both work at once and make a new version, as a saved change does. */
function useVersionWrite<I, O>(url: string) {
  const qc = useQueryClient();
  const key = useCrmKey();
  return useMutation({ mutationFn: (input: I) => post<O>(url, input as object), onSuccess: () => qc.invalidateQueries({ queryKey: key() }) });
}
export const useMergeStage = () => useVersionWrite<{ version: number; pipelineKey: string; from: string; into: string }, { version: number; moved: number }>('/crm/setup/merge-stage');
export const useGoBack = () => useVersionWrite<{ version: number; to: number }, { version: number; moved: number }>('/crm/setup/go-back');
export function useSetupVersions() {
  const key = useCrmKey();
  return useQuery({ queryKey: key('setup-versions'), queryFn: () => get<SetupVersion[]>('/crm/setup/versions') });
}

// ── import: the file stays in the browser and goes along with each step ─────

function upload(file: File, fields: Record<string, string> = {}): FormData {
  const form = new FormData();
  // The fields first: the server reads the upload in order.
  for (const [name, value] of Object.entries(fields)) form.append(name, value);
  form.append('file', file);
  return form;
}
/** Leads are what a list is when nothing is said. */
const kindOf = (what: ImportKind): Record<string, string> => (what === 'leads' ? {} : { what });
export const useReadFile = () => useMutation({ mutationFn: async ({ file, what }: { file: File; what: ImportKind }) => apiData<ReadFile>(await api.post('/crm/imports/read', upload(file, kindOf(what)))) });
export const useCheckImport = () =>
  useMutation({ mutationFn: async ({ file, what, columns, shopId }: { file: File; what: ImportKind; columns: ColumnMap; shopId: string }) => apiData<ImportCheck>(await api.post('/crm/imports/check', upload(file, { ...kindOf(what), columns: JSON.stringify(columns), shopId }))) });
export const useSaveImport = () =>
  useWrite(async ({ file, what, columns, key, proof, ...choices }: ImportChoices & { file: File; what: ImportKind; columns: ColumnMap; key: string }) =>
    apiData<ImportResult>(await api.post('/crm/imports', upload(file, { ...kindOf(what), columns: JSON.stringify(columns), ...choices, ...(choices.agreed === 'unknown' || !proof.trim() ? {} : { proof: proof.trim() }), key }))));
export const useTakeBackImport = () => useWrite((id: string) => post<{ removed: number; kept: number }>(`/crm/imports/${id}/take-back`));

// ── automations ─────────────────────────────────────────────────────────────

export function useAutomationChoices(enabled: boolean) {
  const key = useCrmKey();
  return useQuery({ queryKey: key('automation-choices'), queryFn: () => get<AutomationChoices>('/crm/automations/choices'), enabled, staleTime: 60_000 });
}

export function useLeadRuns(leadId: string) {
  const key = useCrmKey();
  return useQuery({ queryKey: key('runs', leadId), queryFn: () => get<AutomationRun[]>(`/crm/leads/${leadId}/automation-runs`) });
}

/** The runs that stopped with an error, over all the leads this person may see. */
export function useFailedRuns() {
  const key = useCrmKey();
  return useQuery({ queryKey: key('runs', 'failed'), queryFn: () => get<AutomationRun[]>('/crm/automation-runs', { state: 'FAILED' }) });
}

/** Stops a run, or lets a failed one go on. The lead may have changed with it. */
export function useRunAction(leadId: string) {
  const key = useCrmKey();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action, sent }: { id: string; action: 'stop' | 'retry'; sent?: boolean }) => post<AutomationRun>(`/crm/automation-runs/${id}/${action}`, sent ? { sent } : {}),
    onSettled: () => Promise.all([client.invalidateQueries({ queryKey: key('runs') }), client.invalidateQueries({ queryKey: key('lead', leadId) })]),
  });
}

/** Puts a lead into a series. Its first step may go at once. */
export function usePutInSeries(leadId: string) {
  const key = useCrmKey();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (series: string) => post<AutomationRun>(`/crm/leads/${leadId}/series`, { key: series }),
    onSettled: () => Promise.all([client.invalidateQueries({ queryKey: key('runs') }), client.invalidateQueries({ queryKey: key('lead', leadId) })]),
  });
}

export function useTestAutomation(leadId: string) {
  return useMutation({ mutationFn: (automation: Automation) => post<AutomationPreview>('/crm/automations/test', { leadId, automation }) });
}

/**
 * The phone's queue of receipts and issues, joined to the server (rules in lib/offline-queue). A
 * document is sent only while its own company is open, is saved once, and is posted once when
 * "Save & Post" asked for that. A refused one waits on the page "Not sent yet" to be corrected or deleted.
 */
import { api } from '@/api/client';
import { whenConfirmed } from '@/lib/auth/confirmed';
import { useAuthStore, type AuthUser } from '@/store/authStore';
import { mobileConfigKey, type MobileConfig } from '@/hooks/use-mobile-config';
import { fetchShops } from '@/hooks/use-shops';
import { describeError, NotSentError } from '@/lib/errors';
import { unwrapData } from '@/lib/envelope';
import { worksOnlyForHr } from '@/lib/hr/who';
import { inShop } from '@/lib/in-shop';
import { workStorage } from '@/lib/room';
import { newSaveKey } from '@/lib/save-key';
import { idempotencyHeaders, readCheck } from '@/lib/save-once';
import { alertKeys, dashboardKeys, giKeys, grKeys, poKeys, productKeys, reportKeys, waitingKeys } from '@/lib/query-keys';
import { refusedWords } from '@/lib/queue-words';
import { receivedIn } from '@/lib/receipt-form';
import { tellRefusal } from '@/lib/waiting-news';
import { workCopy } from '@/lib/work-copy-store';
import {
  isUnsent,
  moduleStamp,
  numberOf,
  OfflineQueue,
  rowsOf,
  rulesShop,
  rulesToSaveUnder,
  visibleRows,
  type OfflineOperation,
  type QueuePath,
  type QueueRefusal,
} from './offline-queue';
import { queryClient } from './query-client';

/**
 * The document was written to the device queue but has not reached the server
 * yet. Not a failure: it is sent on the next sync and can be followed on the page "Not sent yet".
 */
export class QueuedOfflineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'QueuedOfflineError';
  }
}

/**
 * The phone already holds this save with other values: the form is not that document, and the changes
 * it shows have not been queued or sent. The screen keeps it.
 */
export class AlreadyQueuedError extends Error {
  constructor() {
    super('An earlier version of this is already on this phone and is still sent as it was. Saving this one too records both: look in “Not sent yet” first.');
    this.name = 'AlreadyQueuedError';
  }
}

/**
 * The server refused the document. Shaped like a refused request, so a form can mark its fields.
 * `keptRowId` is set when the document stays on the phone (a correction of a stuck one).
 */
export class DocumentRefusedError extends Error {
  readonly response: { status: number; data: { error: { code?: string; message: string; details: Array<{ path: string; message: string }> } } };
  constructor(refusal: QueueRefusal, readonly keptRowId?: string) {
    super(refusal.message);
    this.name = 'DocumentRefusedError';
    this.response = {
      status: refusal.status ?? 409,
      data: { error: { code: refusal.code, message: refusal.message, details: Object.entries(refusal.fields).map(([path, message]) => ({ path, message })) } },
    };
  }
}

export const warehouseQueue = new OfflineQueue(workStorage, 'warehouse-intents-v1');

// What is shown of it is read from the phone again when something in it has changed, and never by the clock.
warehouseQueue.onChange(() => void queryClient.invalidateQueries({ queryKey: waitingKeys.all }));

function signedIn() {
  const user = useAuthStore.getState().user;
  // Nothing leaves the phone without a person, so a row that was next is not marked as one that may have arrived.
  if (!user) throw new NotSentError('Sign in first.');
  return { user, userId: user.id, companyId: user.companyId ?? 'none' };
}

export const queueOwner = () => {
  const { user } = signedIn();
  return `${user.id}:${user.shopId ?? 'organization'}`;
};

/** This person's rows that can be acted on while this company is open. */
function actionable(): (row: OfflineOperation) => boolean {
  const { userId, companyId } = signedIn();
  return (row) => row.owner.startsWith(`${userId}:`) && (!row.companyId || row.companyId === companyId);
}

/** The documents that were made on this phone in the company that is open, what is finished among them. */
export async function queuedDocuments(): Promise<OfflineOperation[]> {
  const { userId, companyId } = signedIn();
  return visibleRows(await warehouseQueue.list(), userId, companyId);
}

export async function queuedDocument(id: string): Promise<OfflineOperation | null> {
  return (await queuedDocuments()).find((row) => row.id === id) ?? null;
}

const ownShop = ({ homeShopId, shopId }: AuthUser): string | null => homeShopId ?? shopId ?? null;

/** The settings as they are in a shop, or in the person's own. */
const readSettings = async (shopId: string | null): Promise<MobileConfig> => unwrapData<MobileConfig>((await api.get('/me/config', { headers: inShop(shopId) })).data);

/** The settings of the shops that the rows of one run were saved under, each read once. */
class SettingsByShop {
  private read = new Map<string | null, Promise<MobileConfig>>();

  of(shopId: string | null): Promise<MobileConfig> {
    const known = this.read.get(shopId);
    return known ?? this.again(shopId);
  }

  again(shopId: string | null): Promise<MobileConfig> {
    const reading = readSettings(shopId);
    this.read.set(shopId, reading);
    return reading;
  }
}

/** The settings that are on the phone for this person in this company, each with the shop it was asked for. */
function keptSettings(user: AuthUser) {
  const [kind, person, , company] = mobileConfigKey(user, null);
  return queryClient.getQueryCache().findAll({ queryKey: [kind, person] }).flatMap(({ queryKey, state }) => {
    const config = state.data as MobileConfig | undefined;
    return config && queryKey[3] === company ? [{ shopId: typeof queryKey[2] === 'string' ? queryKey[2] : null, readAt: state.dataUpdatedAt, config }] : [];
  });
}

const sentListeners = new Set<() => void>();
/** Tells `listener` that documents of the queue have reached the server. Answers how to stop. */
export function onDocumentsSent(listener: () => void): () => void {
  sentListeners.add(listener);
  return () => void sentListeners.delete(listener);
}

/** What came with a receipt that is posted now is not offered again out of the copied order. Said here, as the finished row does not keep its lines. */
function noteReceived(row: OfflineOperation): void {
  const received = receivedIn(row);
  if (received) void workCopy.receive(received.orderId, received.items);
}

/** Lists, products and totals after a queued document reached the server. */
function refreshAfterSave() {
  sentListeners.forEach((listener) => listener());
  for (const queryKey of [grKeys.all, giKeys.all, poKeys.all, productKeys.all, dashboardKeys.all, alertKeys.all, reportKeys.all]) {
    void queryClient.invalidateQueries({ queryKey });
  }
}

/** The person and company whose shops have been compared with the earlier rows, this run of the app. */
let adoptedFor: string | null = null;

/** Rows of an earlier build do not name their company: the shop they are for does. */
async function adoptEarlierRows(userId: string, companyId: string): Promise<void> {
  try {
    await warehouseQueue.adopt(userId, companyId, new Set((await fetchShops()).map((shop) => shop.id)));
    adoptedFor = `${userId}:${companyId}`;
  } catch {
    // They stay listed and unsent until the shops can be read.
  }
}

const progress = (rows: OfflineOperation[]) => rows.map((row) => `${row.id}:${row.documentId ?? ''}:${row.posted ? 'p' : ''}`).join('|');

export async function syncWarehouseQueue(): Promise<OfflineOperation[]> {
  // As the app opens, a role from before says nothing about what they may send now.
  await whenConfirmed();
  const { user, userId, companyId } = signedIn();
  const before = await warehouseQueue.list();
  // Somebody who works only for HR now has no stock pages: what they made before stays here, unsent.
  if (worksOnlyForHr(user)) return before;
  const own = visibleRows(before, userId, companyId);
  const earlier = adoptedFor !== `${userId}:${companyId}` && own.some((row) => !row.companyId && isUnsent(row));
  const first = own.find((row) => row.companyId && row.state === 'pending');
  // Nothing to send: the server is not asked for anything.
  if (!earlier && !first) return before;

  const home = ownShop(user);
  const settings = new SettingsByShop();
  await settings.of(first ? rulesShop(first, home) : home); // fail closed when offline or access revoked
  if (earlier) await adoptEarlierRows(userId, companyId);
  const sameSession = () => {
    const now = signedIn();
    if (now.userId !== userId || now.companyId !== companyId || worksOnlyForHr(now.user)) throw new NotSentError('Session changed');
  };
  const rulesFor = (row: OfflineOperation) => settings.of(rulesShop(row, home));
  const rows = await warehouseQueue.sync(rowsOf(userId, companyId), rulesFor, {
    create: async (row) => {
      sameSession();
      const config = await rulesFor(row);
      const send = async ({ version }: MobileConfig) =>
        (await api.post(row.path, row.payload, { headers: { ...inShop(row.shopId), ...idempotencyHeaders(row.id), 'x-mobile-config-version': String(version) } })).data;
      try {
        return await send(config);
      } catch (error) {
        if (describeError(error).code !== 'MOBILE_CONFIG_CHANGED') throw error;
        // Settings were published meanwhile: send again if this section's own rules are as they were.
        const fresh = await settings.again(rulesShop(row, home));
        if (moduleStamp(fresh, row.path) !== moduleStamp(config, row.path)) throw error;
        return send(fresh);
      }
    },
    post: async (row) => {
      sameSession();
      await api.post(`${row.path}/${row.documentId}/post`, undefined, { headers: { ...inShop(row.shopId), ...idempotencyHeaders(`${row.id}:post`) } });
      noteReceived(row);
    },
    isPosted: async (row) => {
      sameSession();
      const isPosted = unwrapData<{ status?: string }>((await api.get(`${row.path}/${row.documentId}`, { headers: inShop(row.shopId) })).data).status === 'POSTED';
      if (isPosted) noteReceived(row);
      return isPosted;
    },
    // Whoever still waits at its form hears it there.
    onRefused: (row) => (saving.has(row.id) ? undefined : tellRefusal(refusedWords(row))),
  });
  if (progress(rows) !== progress(before)) refreshAfterSave();
  return rows;
}

/**
 * Before a stuck document is corrected or deleted: does the server hold it after all? The document's
 * id when it does (the row is then marked saved), null when it does not. Throws when the server
 * cannot be asked and an earlier send went unanswered, as it may be there.
 */
export async function settleStuck(row: OfflineOperation): Promise<string | null> {
  let found;
  try {
    found = readCheck(unwrapData((await api.get(`/saves/${encodeURIComponent(row.id)}`, { headers: inShop(row.shopId) })).data));
  } catch (error) {
    // The only answer this key ever had was a refusal, so nothing was saved under it. An earlier
    // build did not note its unanswered sends, so its rows are always asked about.
    if (row.stamp === 'module' && !row.unanswered) return null;
    throw error;
  }
  if (!found.saved) return null;
  await warehouseQueue.markSaved(row.id, actionable(), found.id);
  refreshAfterSave();
  return found.id;
}

/** "Send again": the same document under the same key, as checked against today's settings. */
export async function sendQueuedAgain(row: OfflineOperation): Promise<void> {
  const config = await readSettings(row.shopId);
  await warehouseQueue.sendAgain(row.id, actionable(), { config: moduleStamp(config, row.path), stamp: 'module', rulesOf: row.shopId });
  await syncWarehouseQueue();
}

export async function discardQueued(id: string): Promise<void> {
  await warehouseQueue.discard(id, actionable());
}

export type SavedIntent = {
  documentId: string;
  /** "GR-7" */
  documentNumber?: string;
  posted: boolean;
  /** Saved as a draft although posting was asked: why. */
  postError: string | null;
};

export type IntentOptions = {
  post?: boolean;
  /** The form as it is, to open it again if the server refuses it later. */
  form?: unknown;
  /** The refused row this one corrects. */
  replaces?: string;
};

/** Saves still on their way, so a second tap shares the first one's answer instead of racing it. */
const saving = new Map<string, { sent: string; answer: Promise<SavedIntent> }>();

export function createWarehouseIntent(path: QueuePath, payload: Record<string, unknown>, id?: string, options: IntentOptions = {}): Promise<SavedIntent> {
  if (!id) return saveIntent(path, payload, undefined, options);
  const sent = JSON.stringify([path, payload, options.post === true]);
  const running = saving.get(id);
  if (running?.sent === sent) return running.answer;
  const answer: Promise<SavedIntent> = saveIntent(path, payload, id, options).finally(() => {
    // The other button's save may hold the place by now.
    if (saving.get(id)?.answer === answer) saving.delete(id);
  });
  saving.set(id, { sent, answer });
  return answer;
}

async function saveIntent(path: QueuePath, payload: Record<string, unknown>, id: string | undefined, options: IntentOptions): Promise<SavedIntent> {
  // New intents require a previously verified config. Once saved, retries survive
  // restarts and preserve the original key after an uncertain network outcome.
  const { user, companyId } = signedIn();
  const owner = queueOwner();
  const rules = rulesToSaveUnder(keptSettings(user));
  if (!rules) throw new Error('Connect once, so that this phone knows the settings of your company.');
  const { config } = rules;
  if (!config.modules[path.slice(1)]?.usable) throw new Error('This is not turned on for you.');
  const operationId = id ?? newSaveKey();
  const mine = actionable();
  const queued = await warehouseQueue.put(
    {
      id: operationId,
      owner,
      companyId,
      shopId: String(payload.shopId),
      config: moduleStamp(config, path),
      stamp: 'module',
      rulesOf: rules.shopId,
      path,
      payload,
      state: 'pending',
      post: options.post === true,
      form: options.form,
      savedAt: Date.now(),
    },
    mine,
    { replaces: options.replaces },
  );
  if (!queued) throw new AlreadyQueuedError();
  let rows: OfflineOperation[];
  try {
    rows = await syncWarehouseQueue();
  } catch {
    throw new QueuedOfflineError('Saved on this phone. It is sent when you are back online: see “Not sent yet”.');
  }
  const row = rows.find((item) => item.id === operationId && mine(item));
  if (row?.documentId) {
    return {
      documentId: row.documentId,
      documentNumber: numberOf(row),
      posted: row.posted === true,
      postError: row.postError ?? (row.post && !row.posted ? 'It will be posted when the connection is back.' : null),
    };
  }
  // Gone, where a saved row stays: refused to the other button's save, which took it off again. The form keeps it.
  if (!row) throw new Error('This was not saved. Try again.');
  // Still pending means the outcome is unknown (timeout, dropped connection): queued, not failed.
  // Done without a document id would be an answer the phone could not read: it is left to that page too.
  if (row.state !== 'conflict') {
    throw new QueuedOfflineError('Saved on this phone. It is sent when the connection is stable: see “Not sent yet”.');
  }
  if (row.unanswered) throw new QueuedOfflineError(row.error ?? 'Could not save. Look in “Not sent yet”.');
  const refusal = row.refusal ?? { message: row.error ?? 'Could not save.', fields: {} };
  // A correction stays on the phone until it is saved; a new form still holds what was typed.
  if (options.replaces) throw new DocumentRefusedError(refusal, operationId);
  await warehouseQueue.remove(operationId);
  throw new DocumentRefusedError(refusal);
}

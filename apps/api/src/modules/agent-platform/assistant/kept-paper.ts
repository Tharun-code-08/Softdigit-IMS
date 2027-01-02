/**
 * What the message of a paper keeps while the paper waits to be read by the queue (`payload.paper`). `attempt` is new for each
 * try: a job of an earlier try finds another one here, and stops. The pages themselves are in storage, under `keys`.
 */
export type KeptPaper = {
  attempt: string;
  keys: string[];
  names: string[];
  /** What the person wrote with the paper; empty when nothing. */
  note: string;
  /** The shop they worked in, and the app they sent it from: the paper is read as if they had waited for it. */
  shopId: string | null;
  client: string | null;
};

const text = (value: unknown): value is string => typeof value === 'string';
const texts = (value: unknown): value is string[] => Array.isArray(value) && value.every(text);

/** The paper a message keeps, or null when it keeps none. */
export function keptPaper(payload: unknown): KeptPaper | null {
  const paper = payload && typeof payload === 'object' ? (payload as { paper?: unknown }).paper : null;
  if (!paper || typeof paper !== 'object') return null;
  const { attempt, keys, names, note, shopId, client } = paper as Record<string, unknown>;
  if (!text(attempt) || !texts(keys) || !texts(names)) return null;
  return { attempt, keys, names, note: text(note) ? note : '', shopId: text(shopId) ? shopId : null, client: text(client) ? client : null };
}

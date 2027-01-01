/**
 * Expo's push service (mobile roadmap A12). The phone app registers an Expo push token
 * (`getExpoPushTokenAsync`); Expo forwards each message to Firebase (Android) or Apple. Android
 * delivery needs the FCM key in the app's Expo (EAS) project, which is set up outside this code.
 *
 * https://docs.expo.dev/push-notifications/sending-notifications/
 */
export const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
/** Expo accepts at most 100 messages per request. */
export const EXPO_BATCH = 100;
/** How many receipts are asked for in one request. */
export const EXPO_RECEIPT_BATCH = 300;

export type ExpoMessage = {
  to: string;
  title: string;
  body: string;
  data: Record<string, string>;
  sound: 'default';
  priority: 'high';
};

/** One answer per message, in order. `gone` = the phone no longer accepts this token. `id` asks for its receipt. */
export type ExpoResult = { token: string; ok: boolean; gone: boolean; error?: string; id?: string };
/** What became of a message Expo accepted: whether Firebase or Apple took it. */
export type ExpoReceipt = { id: string; ok: boolean; gone: boolean; error?: string };

type Answer = { status?: string; id?: string; message?: string; details?: { error?: string } };

export function isExpoPushToken(token: string | null | undefined): token is string {
  return typeof token === 'string' && /^Expo(nent)?PushToken\[[^\]\s]{10,200}\]$/.test(token.trim());
}

type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export class ExpoPushClient {
  constructor(
    private readonly options: { url?: string; accessToken?: string; timeoutMs?: number },
    private readonly fetchFn: Fetch = fetch as unknown as Fetch,
  ) {}

  async send(messages: ExpoMessage[]): Promise<ExpoResult[]> {
    const results: ExpoResult[] = [];
    for (let i = 0; i < messages.length; i += EXPO_BATCH) {
      results.push(...(await this.sendBatch(messages.slice(i, i + EXPO_BATCH))));
    }
    return results;
  }

  /** The receipts of accepted messages. One Expo does not have yet is left out of the answer. */
  async getReceipts(ids: string[]): Promise<ExpoReceipt[]> {
    // Beside the address messages are sent to, so a stand-in server answers both.
    const url = new URL('getReceipts', this.options.url || EXPO_PUSH_URL).toString();
    const receipts: ExpoReceipt[] = [];
    for (let i = 0; i < ids.length; i += EXPO_RECEIPT_BATCH) {
      const payload = (await this.post(url, { ids: ids.slice(i, i + EXPO_RECEIPT_BATCH) })) as { data?: Record<string, Answer> };
      for (const [id, receipt] of Object.entries(payload?.data ?? {})) {
        if (receipt?.status === 'ok') receipts.push({ id, ok: true, gone: false });
        else {
          const error = receipt?.details?.error ?? receipt?.message ?? 'Unknown error';
          receipts.push({ id, ok: false, gone: receipt?.details?.error === 'DeviceNotRegistered', error });
        }
      }
    }
    return receipts;
  }

  private async sendBatch(batch: ExpoMessage[]): Promise<ExpoResult[]> {
    const payload = (await this.post(this.options.url || EXPO_PUSH_URL, batch)) as { data?: Answer[] };
    const tickets = Array.isArray(payload?.data) ? payload.data : [];
    return batch.map((m, i) => {
      const t = tickets[i];
      if (t?.status === 'ok') return { token: m.to, ok: true, gone: false, ...(t.id ? { id: t.id } : {}) };
      const error = t?.details?.error ?? t?.message ?? 'No answer for this message';
      return { token: m.to, ok: false, gone: t?.details?.error === 'DeviceNotRegistered', error };
    });
  }

  private async post(url: string, body: unknown): Promise<unknown> {
    const headers: Record<string, string> = { accept: 'application/json', 'content-type': 'application/json' };
    if (this.options.accessToken) headers.authorization = `Bearer ${this.options.accessToken}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.options.timeoutMs ?? 10_000);
    try {
      const res = await this.fetchFn(url, { method: 'POST', headers, body: JSON.stringify(body), signal: controller.signal });
      // A refused request as a whole (bad access token, Expo down) throws, so the job retries.
      if (!res.ok) throw new Error(`Expo push service answered ${res.status}`);
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }
}

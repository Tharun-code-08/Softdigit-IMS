import { typedEmail, typedPhone, typedText, type Typed } from '../forms/form-content';

/** What Meta sends and gives about a lead of a Facebook or Instagram form (#1092). */
export type Notice = { pageId: string; leadgenId: string };
export type MetaLead = { platform?: unknown; campaign_name?: unknown; field_data?: unknown };
type NoticeBody = { object?: unknown; entry?: Array<{ changes?: Array<{ field?: unknown; value?: { page_id?: unknown; leadgen_id?: unknown } } | null> } | null> };

/** Meta's ids can be longer than a number holds exactly, so long bare numbers are read as text. */
const LONG_NUMBER = /([:[,]\s*)(\d{16,})(?=\s*[,}\]])/g;
const metaId = (value: unknown): string | null => (typeof value === 'string' || typeof value === 'number' ? (/^\d{1,40}$/.exec(String(value))?.[0] ?? null) : null);

/** The leads a signed notice tells of. Only the ids are in it: the lead itself is asked for afterwards. */
export function noticesOf(raw: Buffer): Notice[] {
  let body: NoticeBody;
  try {
    body = JSON.parse(raw.toString('utf8').replace(LONG_NUMBER, '$1"$2"')) as NoticeBody;
  } catch {
    return [];
  }
  if (body?.object !== 'page' || !Array.isArray(body.entry)) return [];
  return body.entry
    .flatMap((entry) => (Array.isArray(entry?.changes) ? entry.changes : []))
    .flatMap((change) => {
      const [pageId, leadgenId] = [metaId(change?.value?.page_id), metaId(change?.value?.leadgen_id)];
      return change?.field === 'leadgen' && pageId && leadgenId ? [{ pageId, leadgenId }] : [];
    });
}

/** The fields Meta fills from the person's profile. Everything else is a question of the form. */
const KNOWN = new Set(['full_name', 'first_name', 'last_name', 'phone_number', 'work_phone_number', 'email', 'work_email', 'city']);
/** Meta's testing tool fills a form with values that begin like this. */
const DUMMY = '<test lead:';

export function typedLead(lead: MetaLead, campaign: string | null): { typed: Typed; isTest: boolean } {
  const rows = (Array.isArray(lead.field_data) ? lead.field_data : []) as Array<{ name?: unknown; values?: unknown } | null>;
  const fields = rows.flatMap((row) => {
    const name = typedText(row?.name, 120);
    const value = (Array.isArray(row?.values) ? row.values : []).map((one) => typedText(one, 300)).filter(Boolean).join(', ');
    return name && value ? [{ name, value: value.slice(0, 300) }] : [];
  });
  const of = (...names: string[]) => names.map((name) => fields.find((one) => one.name === name)?.value).find(Boolean) ?? null;
  const platform = String(lead.platform).toLowerCase() === 'ig' ? 'instagram' : 'facebook';
  const phone = typedPhone(of('phone_number')) ?? typedPhone(of('work_phone_number'));
  const email = typedEmail(of('email')) ?? typedEmail(of('work_email'));
  const given = of('full_name') ?? ([of('first_name'), of('last_name')].filter(Boolean).join(' ') || null);
  const unread = of('phone_number', 'work_phone_number');
  return {
    isTest: fields.some((one) => one.value.startsWith(DUMMY)),
    typed: {
      platform,
      name: typedText(given ?? phone ?? email, 120) ?? (platform === 'instagram' ? 'Instagram lead' : 'Facebook lead'),
      phone,
      email,
      city: typedText(of('city'), 80),
      // A number we cannot read is still kept for staff to read.
      message: !phone && unread ? `Phone as typed: ${unread}` : null,
      answers: fields
        .filter((one) => !KNOWN.has(one.name))
        .slice(0, 10)
        .map((one) => ({ question: one.name.replace(/_/g, ' '), answer: one.value })),
      campaign: campaign ?? typedText(lead.campaign_name, 100),
      // An ad form is not permission to send offers.
      ticks: [],
      textVersion: null,
    },
  };
}

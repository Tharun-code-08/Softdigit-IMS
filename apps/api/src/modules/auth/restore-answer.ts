import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server';

/** What Android hands over for a key, as the phone sends it on. Only the fields below are read; there are more, and newer versions add some. */
const TEXT = /^[A-Za-z0-9_-]{1,8192}$/;
/** The longest id a key may have: 1023 bytes. */
const ID = /^[A-Za-z0-9_-]{1,1364}$/;

const fieldsOf = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});

/** These fields, when each of them is there as base64url. */
function textsOf<K extends string>(value: unknown, names: readonly K[]): Record<K, string> | null {
  const fields = fieldsOf(value);
  if (!names.every((name) => typeof fields[name] === 'string' && TEXT.test(fields[name] as string))) return null;
  return Object.fromEntries(names.map((name) => [name, fields[name]])) as Record<K, string>;
}

function idOf(value: unknown): string | null {
  const { id, rawId, type } = fieldsOf(value);
  return typeof id === 'string' && ID.test(id) && rawId === id && type === 'public-key' ? id : null;
}

/** The answer of a key that was just made; null when it is none. */
export function newKeyAnswer(raw: unknown): RegistrationResponseJSON | null {
  const id = idOf(raw);
  const response = textsOf(fieldsOf(raw).response, ['clientDataJSON', 'attestationObject']);
  return id && response ? { id, rawId: id, type: 'public-key', response, clientExtensionResults: {} } : null;
}

/** The answer of a key that was carried over; null when it is none. It always says whose key it is (`userHandle`). */
export function carriedKeyAnswer(raw: unknown): (AuthenticationResponseJSON & { response: { userHandle: string } }) | null {
  const id = idOf(raw);
  const response = textsOf(fieldsOf(raw).response, ['clientDataJSON', 'authenticatorData', 'signature', 'userHandle']);
  return id && response ? { id, rawId: id, type: 'public-key', response, clientExtensionResults: {} } : null;
}

/** The question that was signed, in an answer; empty when it cannot be read. */
export function questionIn({ response }: { response: { clientDataJSON: string } }): string {
  try {
    const { challenge } = fieldsOf(JSON.parse(Buffer.from(response.clientDataJSON, 'base64url').toString('utf8')));
    return typeof challenge === 'string' ? challenge : '';
  } catch {
    return '';
  }
}

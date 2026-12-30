/** The longest address that mail servers accept. */
const LONGEST = 254;

/** Whether a text has the shape of an email address. Reads it once, so no text can make it slow. */
export function isEmailAddress(text: string): boolean {
  if (text.length > LONGEST || /\s/.test(text)) return false;
  const at = text.indexOf('@');
  if (at < 1 || at !== text.lastIndexOf('@')) return false;
  const host = text.slice(at + 1);
  const dot = host.lastIndexOf('.');
  return dot > 0 && dot < host.length - 1;
}

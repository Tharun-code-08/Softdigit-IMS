/**
 * The settings with the tag that the server gave them. Asked with the tag, it answers "not changed" in place of sending them all again. In the
 * memory only, and for one person, company and shop each. No native imports: tested in settings-tag.test.ts.
 */
type Tagged = { tag: string; settings: unknown };
const kept = new Map<string, Tagged>();

/** `settings`: null when the answer held none. */
export type TaggedAnswer<T> = { isSame: boolean; settings: T | null; tag: string | null };

/** `whose`: the person, the company and the shop. `ask` sends the tag along, when there is one. */
export async function readTagged<T>(whose: string, ask: (tag: string | null) => Promise<TaggedAnswer<T>>): Promise<T> {
  const before = kept.get(whose);
  let answer = await ask(before?.tag ?? null);
  // The same object, so that no page is drawn again.
  if (answer.isSame && before) return before.settings as T;
  if (!answer.settings && before) {
    // Something on the way has made an empty answer of "not changed". Asked without the tag there is a whole one.
    kept.delete(whose);
    answer = await ask(null);
  }
  const { settings, tag } = answer;
  if (!settings) throw new Error('The settings could not be read.');
  if (tag) kept.set(whose, { tag, settings });
  else kept.delete(whose);
  return settings;
}

/** With the rest of what was read, at a sign-out and a change of company. */
export const forgetTaggedSettings = (): void => kept.clear();

/**
 * What was refused while nobody waited for it at a form is said in a message (hooks/use-waiting-work). Each kind of waiting work tells
 * it here, in a whole sentence. No native imports.
 */
type Listener = (words: string) => void;
const listeners = new Set<Listener>();

export const tellRefusal = (words: string): void => listeners.forEach((listener) => listener(words));

/** Answers how to stop. */
export function onRefusal(listener: Listener): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

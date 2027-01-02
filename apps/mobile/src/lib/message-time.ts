/** How long a message lies over the page (components/Toast). Pure, tested in message-time.test.ts. */

/** For a short one, such as "Saved". */
export const MESSAGE_MS = 2600;
/** Slow enough for somebody who reads little English. */
const MS_A_LETTER = 60;

/** A long message stays longer. `least`: what whoever shows it asks for. */
export const messageTime = (message: string, least: number = MESSAGE_MS): number => Math.max(least, message.length * MS_A_LETTER);

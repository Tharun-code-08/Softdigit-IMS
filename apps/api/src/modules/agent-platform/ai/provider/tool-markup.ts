/**
 * Tool calls written as text. A model is meant to call a tool through the API's own tool-call field; sometimes it
 * writes the call into its reply instead, in its training format (DeepSeek: `<｜DSML｜function_calls>` or
 * `<｜tool▁calls▁begin｜>`; others: `<function_calls>`, `<invoke name=…>`, `<tool_call>`). Nothing runs, and the
 * person would be shown the markup together with the model's own notes about its tools, so such a reply is never sent.
 *
 * The bars may be the full-width `｜` (U+FF5C) the models use or a plain `|`, with or without spaces around them
 * (that is how a phone shows them: "< | DSML | function_calls").
 */
const BAR = '[|｜]';
const TOOL_MARKUP: readonly RegExp[] = [
  // DeepSeek V3.2: <｜DSML｜function_calls>, <｜DSML｜invoke name="…">, <｜DSML｜parameter …>
  new RegExp(`${BAR}\\s*DSML\\s*${BAR}`, 'i'),
  // DeepSeek V3 / R1: <｜tool▁calls▁begin｜>, <｜tool▁call▁begin｜>, <｜tool▁sep｜>
  new RegExp(`<\\s*${BAR}\\s*tool[▁_ ]?(?:calls?[▁_ ]?(?:begin|end)|sep)\\s*${BAR}\\s*>`, 'i'),
  // Generic XML tool calls, with or without a namespace prefix.
  /<\/?\s*(?:[a-z]+:)?function_calls\s*>/i,
  /<\s*(?:[a-z]+:)?invoke\s+name\s*=/i,
  // Qwen / Hermes style.
  /<\/?\s*tool_call\s*>/i,
];

/** Whether a reply contains a tool call written as text. */
export function hasToolCallMarkup(text: string | null | undefined): boolean {
  if (!text) return false;
  return TOOL_MARKUP.some((pattern) => pattern.test(text));
}

/**
 * The beginnings of tool-call markup, for a stream guard that holds text back while it could still be one. Held text
 * that turns out to be markup is never shown; the provider then starts the reply again.
 */
export const TOOL_MARKUP_STARTS: readonly string[] = ['<｜DSML｜', '<|DSML|', '<｜tool▁calls▁begin｜>', '<function_calls>', '<tool_call>'];

/** Said to the model before it is asked once more, after a reply that wrote a tool call as text. */
export const TOOL_MARKUP_RETRY_NOTE =
  'Your last reply wrote a tool call as text, which the person would have seen. Call tools only through the ' +
  'tool-calling interface, never as text or markup. If no tool is needed, answer the person in plain words, without ' +
  'describing your tools or what you are about to do.';

/** A model wrote its tool calls as text again after being asked not to. */
export class ToolMarkupReplyError extends Error {
  constructor(provider: string) {
    super(`${provider} wrote a tool call as text twice in one turn`);
    this.name = 'ToolMarkupReplyError';
  }
}

/** Said to the model before it is asked once more, after a turn that ended with nothing said. */
export const EMPTY_REPLY_NOTE =
  'You have not said anything to the person yet. Look at what the tools returned and at the conversation: if you now have ' +
  'what the draft or the answer needs, make the draft or answer in plain words; if something only the person can tell you ' +
  'is missing, ask for just that, in one short question. Never reply with nothing.';

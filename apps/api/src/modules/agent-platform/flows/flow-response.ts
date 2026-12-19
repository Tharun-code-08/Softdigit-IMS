/** What Meta sends when a person finishes a form: `interactive.nfm_reply.response_json`, a JSON string. */
export type FlowResponse = { token: string; answer: Record<string, unknown> };

/** A completed form is a few short fields; anything much bigger is not one of ours. */
const MAX_RESPONSE_CHARS = 50_000;

/**
 * Reads a form's answer: the flow token (which finds the session) and the values the person sent. Null for anything that is
 * not a JSON object with a token. Nothing in it is trusted: every value is checked against what was offered and against the
 * database before it is used.
 */
export function parseFlowResponse(responseJson: unknown): FlowResponse | null {
  if (typeof responseJson !== 'string' || !responseJson || responseJson.length > MAX_RESPONSE_CHARS) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(responseJson);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const { flow_token: token, ...answer } = parsed as Record<string, unknown>;
  if (typeof token !== 'string' || !token) return null;
  return { token, answer };
}

/** Whether a request got no answer from the server, so that nobody knows whether it was done. */
export function isUnanswered(error: unknown): boolean {
  const status = (error as { response?: { status?: number } } | null)?.response?.status;
  // The last two come from what stands before the server.
  return status === undefined || status === 502 || status === 504;
}

/**
 * Some refusals are written for whoever runs the server (a command to run, a setting to fill in, the database's own
 * words). A phone app is told what a person can act on instead; the code and the request id stay, so support can find
 * the fault. Every other client keeps the sentences it had.
 */
export const PHONE_SERVER_FAULT = 'Something went wrong on our side. Please try again.';
export const PHONE_NOT_AVAILABLE = 'This is not available at the moment. Please try again later.';

/** About how the server is set up, not about what the person did. */
const SERVER_SETUP =
  /on th(is|e) server|on the API server|env var|DATABASE_URL|PLATFORM_ADMIN|PDF engine|redirect URI|URL configuration|not initiali[sz]ed|secret vault|database layer|encryption keys|Payment gateway|Platform SMTP|is not configured\. Contact/i;
const SETUP_CODES = new Set(['TENANT_METERING_UNAVAILABLE', 'RATE_LIMIT_UNAVAILABLE']);
const FAULT_CODES = new Set(['INTERNAL_ERROR', 'SCHEMA_OUT_OF_DATE', 'DATABASE_UNAVAILABLE', 'DATABASE_ERROR']);

type Refusal = { code: string; message: string; details?: unknown; requestId: string };

/** The refusal as a phone app hears it. */
export function forPhone(status: number, error: Refusal): Refusal {
  const { code, message, requestId } = error;
  if (SERVER_SETUP.test(message) || SETUP_CODES.has(code)) return { code, message: PHONE_NOT_AVAILABLE, requestId };
  if (status === 500 || FAULT_CODES.has(code)) return { code, message: PHONE_SERVER_FAULT, requestId };
  // The database's own account of the row it did not find.
  if (code === 'RECORD_NOT_FOUND') return { code, message: 'The requested record could not be found', requestId };
  return error;
}

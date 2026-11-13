/**
 * Boundary for executable tenant extensions — NOT IMPLEMENTED (#196).
 *
 * Today extensions are declarative only: manifests that carry code are refused
 * (EXECUTABLE_CONTENT) and no part of the API or web app runs tenant-supplied
 * JavaScript, Python, SQL or any other code. This file fixes the contract a future
 * implementation must satisfy, so that work starts from the boundary rather than
 * from a shortcut inside this process. See
 * docs/architecture/2026-11-13-declarative-tenant-extensions.md §6.
 *
 * Rules for any implementation:
 * - Code runs in an isolated worker or service (its own process/container), never
 *   in the API or web runtime, with no database credentials of its own.
 * - Each invocation carries a short-lived token the API signs for one tenant, one
 *   actor and one invocation; the tenant comes from that token, never the payload.
 * - Capabilities are granted explicitly by the manifest and re-checked against the
 *   actor's permissions at invocation time; nothing is granted by default.
 * - The worker reaches data only through the API's existing authorized endpoints,
 *   so RLS, guards, stock and accounting ledger services stay in the path.
 * - CPU, memory and payload limits and a hard timeout are enforced by the host.
 * - Every invocation is written to extension_audit_events.
 */

/** A capability a future executable extension could be granted. None exist yet. */
export type ExecutableCapability = never;

export type ExecutableInvocation = {
  /** The tenant, taken from TenantContext by the API — never from the extension. */
  companyId: string;
  actorId: string;
  extensionId: string;
  extensionVersion: string;
  /** A function the manifest declares; resolved by the worker, never evaluated here. */
  entryPoint: string;
  /** Capabilities granted for this call: the manifest's grants that the actor's permissions allow. */
  capabilities: readonly ExecutableCapability[];
  input: Readonly<Record<string, unknown>>;
  limits: { timeoutMs: number; memoryMb: number; maxPayloadBytes: number };
};

export type ExecutableResult =
  | { status: 'succeeded'; output: Readonly<Record<string, unknown>>; durationMs: number }
  | { status: 'failed' | 'timed_out' | 'refused'; reason: string; durationMs: number };

/** What the API would call to run extension code in an isolated worker. No implementation is provided or registered. */
export interface ExecutableExtensionGateway {
  invoke(invocation: ExecutableInvocation, signal: AbortSignal): Promise<ExecutableResult>;
}

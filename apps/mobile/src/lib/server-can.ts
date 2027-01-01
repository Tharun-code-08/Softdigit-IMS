/**
 * What the server this phone talks to can do that an older one cannot (`serverCan` in GET /me/config).
 * An older server refuses a field or a page it does not know, so what needs the newer one is asked about
 * here first and left out without it. A server that sends no list is an older one. Pure, tested in
 * server-can.test.ts.
 */
export function serverCan(config: { serverCan?: unknown } | null | undefined, name: string): boolean {
  const names = config?.serverCan;
  return Array.isArray(names) && names.includes(name);
}

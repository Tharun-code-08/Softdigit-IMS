import * as server from './sample-server';

/*
  The one door between the made-up pages and their stand-in for a server. Employees, logins, history, payroll,
  attendance, leave, roster, shifts, holidays and shops are connected and do not come through here: they use the site's own
  hooks (`@/hooks/use-employees` and its neighbours). The people below are made up, for the page that
  waits for its server.
  When a part here gets its server, write such a hook for it, move its page from `SampleApp` to `HrApp`, and take
  its lines out of this file.
*/

/** How long the sample server takes to save, so "Saving" can be seen. Tests set it to 0. */
export const latency = { save: 700 };

const read = <A extends unknown[], R>(fn: (...args: A) => R) => async (...args: A): Promise<R> => structuredClone(fn(...args));
const save = <A extends unknown[], R>(fn: (...args: A) => R) => async (...args: A): Promise<R> => {
  if (latency.save) await new Promise((resolve) => setTimeout(resolve, latency.save));
  return structuredClone(fn(...args));
};

export const hrApi = {
  me: read(server.me),

  employees: read(server.listEmployees),

  requests: read(server.listRequests),
  permissionPolicy: read(server.permissionPolicy),
  savePermissionPolicy: save(server.savePermissionPolicy),

  parts: read(server.listParts),
  setPart: save(server.setPart),
};

export { HrError } from './sample-server';

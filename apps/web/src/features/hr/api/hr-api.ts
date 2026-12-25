import * as server from './sample-server';

/*
  The one door between the page "Permission" and its stand-in for a server. Everything else is connected and does not come
  through here: it uses the site's own hooks (`@/hooks/use-employees` and its neighbours).
  When permission gets its server, write such a hook for it, move its page from `SampleApp` to `HrApp`, and delete this file
  with everything it stands on.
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
  requests: read(server.listRequests),
  permissionPolicy: read(server.permissionPolicy),
  savePermissionPolicy: save(server.savePermissionPolicy),
};

export { HrError } from './sample-server';

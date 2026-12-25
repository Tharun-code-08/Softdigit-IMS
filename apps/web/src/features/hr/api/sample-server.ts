import * as sample from '../data/sample';
import type { Me, PermissionPolicy, PermissionRequest } from '../data/types';

/*
  A server in memory, so the page "Permission" can be used before it is connected to the API.
  Replace the functions of `hr-api.ts` with real calls and delete this file.
*/

/** What the server says when it refuses. `field` names the field to mark, when there is one. */
export class HrError extends Error {
  constructor(message: string, readonly field?: string) { super(message); }
}

export const SAMPLES = ['default', 'no-requests'] as const;
export type SampleName = (typeof SAMPLES)[number];

const createStore = (name: SampleName) => ({ requests: name === 'no-requests' ? [] : sample.requests(), permission: sample.permissionPolicy() });
let db = createStore('default');

/** Start again from one of the drawn situations. */
export function resetSample(name: SampleName = 'default') {
  db = createStore(name);
}

export const me = (): Me => ({ name: 'Suganya Natarajan', company: sample.COMPANY, today: sample.TODAY });
export const listRequests = (): PermissionRequest[] => db.requests;

export const permissionPolicy = (): PermissionPolicy => db.permission;
export function savePermissionPolicy(policy: PermissionPolicy) {
  if (!(Number(policy.hoursPerMonth) > 0)) throw new HrError('Enter the hours, like 4.', 'hours');
  db.permission = policy;
}

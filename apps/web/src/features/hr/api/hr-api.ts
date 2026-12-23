import * as server from './sample-server';

/*
  The one door between the made-up pages and their stand-in for a server. Employees, logins, history and payroll are
  connected and do not come through here: they use the site's own hooks (`@/hooks/use-employees` and its neighbours).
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
  dashboard: read(server.dashboard),

  employees: read(server.listEmployees),

  attendance: read(server.attendanceOn),
  attendanceMonth: read(server.attendanceMonth),
  enterByHand: save(server.enterByHand),
  lockMonth: save(server.lockMonth),

  roster: read(server.roster),
  assignShifts: save(server.assignShifts),
  shifts: read(server.listShifts),
  saveShift: save(server.saveShift),
  holidays: read(server.listHolidays),
  saveHoliday: save(server.saveHoliday),
  removeHoliday: save(server.removeHoliday),
  shops: read(server.listShops),
  saveShopRules: save(server.saveShopRules),

  requests: read(server.listRequests),
  requestFacts: read(server.requestFacts),
  decideRequest: save(server.decideRequest),
  leaveTypes: read(server.listLeaveTypes),
  saveLeaveType: save(server.saveLeaveType),
  permissionPolicy: read(server.permissionPolicy),
  savePermissionPolicy: save(server.savePermissionPolicy),

  parts: read(server.listParts),
  setPart: save(server.setPart),
};

export { HrError } from './sample-server';

import * as server from './sample-server';

/*
  The one door between the HR pages and the server. Every function is asynchronous already, so
  connecting the real API means replacing the bodies here with calls through `@/api/client`;
  the pages and hooks stay as they are.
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
  nextEmployeeId: read(server.nextEmployeeId),
  saveEmployee: save(server.saveEmployee),
  inviteToApp: save(server.inviteToApp),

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

  runs: read(server.listRuns),
  run: read(server.payrollRun),
  startRun: save(server.startRun),
  buildPayslips: save(server.buildPayslips),
  addPayslipLine: save(server.addPayslipLine),
  sendForReview: save(server.sendForReview),
  approveRun: save(server.approveRun),
  recordPayment: save(server.recordPayment),
  components: read(server.listComponents),
  addComponent: save(server.addComponent),
  setComponentArchived: save(server.setComponentArchived),
  payStructure: read(server.payStructure),
  setPayLine: save(server.setPayLine),
  removePayLine: save(server.removePayLine),

  parts: read(server.listParts),
  setPart: save(server.setPart),
};

export { HrError } from './sample-server';

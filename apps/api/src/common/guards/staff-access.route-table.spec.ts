import { readdirSync, statSync } from 'fs';
import { join } from 'path';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { AFTER_LAST_DAY_KEY } from '../decorators/after-last-day.decorator';
import { ALLOW_HR_ALONE_KEY } from '../decorators/allow-hr-alone.decorator';
import { ALLOW_STAFF_KEY } from '../decorators/allow-staff.decorator';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';

/**
 * Staff logins use only the HR app. They reach the public routes and the ones below, nothing else.
 * Opening another route to them is a security decision: add it here on purpose.
 */
const OPEN_TO_STAFF = [
  // Their own account: asking for it to be deleted, and taking that back.
  'AccountDeletionController.cancel',
  'AccountDeletionController.describe',
  'AccountDeletionController.request',
  'AuthController.logout',
  'AuthController.me',
  'AuthController.mobileLogout',
  'AuthController.mobileSwitchWorkspace',
  'AuthController.switchWorkspace',
  // Joining another company by an invitation sent to their own email address.
  'AuthController.inviteJoin',
  'AuthController.mobileInviteJoin',
  // Joining another company that invited their own proven mobile number.
  'AuthController.joinStaffInvitation',
  'AuthController.staffInvitations',
  // Two-step set-up of their own account: someone parked at that stage could not sign in anywhere else.
  'AuthController.mfaPhoneResend',
  'AuthController.mfaPhoneStart',
  'AuthController.mfaPhoneVerify',
  'AuthController.mfaSettingsCode',
  'AuthController.mfaSettingsDisable',
  'AuthController.mfaSettingsEnrollStart',
  'AuthController.mfaSettingsEnrollVerify',
  'AuthController.mfaStatus',
  // The HR app's first call: the person's own name, companies, employee record and phone.
  'HrAppController.start',
  // The HR app: the person's own check-ins and days, what they ask HR to correct, their leave, their own record, the privacy notice, what they are told and want to be told, and their own payslips. Every address under /hr/me: see test/hr-check-in-http.e2e-spec.ts.
  'MyAttendanceController.now',
  'MyAttendanceController.ofDays',
  'MyCorrectionsController.ask',
  'MyCorrectionsController.cancel',
  'MyCorrectionsController.list',
  'MyFaceController.compare',
  'MyFaceController.consent',
  'MyFaceController.result',
  'MyFaceController.session',
  'MyLeaveController.ask',
  'MyLeaveController.cancel',
  'MyLeaveController.list',
  'MyLeaveController.one',
  'MyLeaveController.preview',
  'MyPermissionController.ask',
  'MyPermissionController.cancel',
  'MyPermissionController.list',
  'MyPermissionController.one',
  'MyPermissionController.preview',
  'MyNoticeController.answer',
  'MyNoticeController.get',
  'MyNoticesController.list',
  'MyNoticesController.opened',
  'MyPayslipsController.list',
  'MyPayslipsController.pdf',
  'MyProfileController.get',
  'NotificationChoicesController.choose',
  'NotificationChoicesController.get',
  'PunchesController.send',
  'PunchesController.sendPhoto',
  // The HR app: where this phone gets its pushes, for the own sign-in alone.
  'PushTokenController.forget',
  'PushTokenController.keep',
  // The HR app: a manager and the requests that wait or waited for them, and the days of the people who report to them.
  'TeamController.calendar',
  'TeamController.decide',
  'TeamController.list',
  'TeamController.one',
  'TeamTodayController.member',
  'TeamTodayController.onTime',
  'TeamTodayController.today',
].sort();

/**
 * Somebody who works for HR alone reaches these beside the HR pages and the list above: what the website and the phone
 * app ask for on every page, and the person's own account and phones.
 */
const OPEN_TO_HR_ALONE = [
  'AuthController.accountSecurity',
  'AuthController.googleLinkStart',
  'AuthController.listSessions',
  'AuthController.mfaSettingsRegenerateBackupCodes',
  'AuthController.mfaSettingsRemoveMethod',
  'AuthController.mobileGoogleLinkStart',
  'AuthController.mobileSignOutEverywhere',
  'AuthController.revokeSession',
  'AuthController.updatePassword',
  'AuthController.updateProfile',
  'DeviceRegistrationController.getUserDevices',
  'DeviceRegistrationController.registerDevice',
  'DeviceRegistrationController.unregisterDevice',
  'EmailChangeController.start',
  'EmailChangeController.verify',
  'HrAccessController.confirm',
  'HrAccessController.sendCode',
  'HrAccessController.status',
  'MeConfigController.config',
  'MeConfigController.setPreferences',
  'NotificationController.deleteNotification',
  'NotificationController.getMyPreferences',
  'NotificationController.getNotifications',
  'NotificationController.getUnreadCount',
  'NotificationController.markAllAsRead',
  'NotificationController.markAsRead',
  'NotificationController.updateMyPreferences',
  'StepUpController.challenge',
  'StepUpController.code',
  'StepUpController.options',
  'StepUpController.registerKey',
  'StepUpController.startEmail',
  'StepUpController.verify',
].sort();

/** What a staff login still does when its person has left: send what waits on the phone for two days, sign out, and go to another company. */
const OPEN_AFTER_LAST_DAY = {
  'AuthController.inviteJoin': 'LEAVE',
  'AuthController.joinStaffInvitation': 'LEAVE',
  'AuthController.logout': 'LEAVE',
  'AuthController.mobileInviteJoin': 'LEAVE',
  'AuthController.mobileLogout': 'LEAVE',
  'AuthController.mobileSwitchWorkspace': 'LEAVE',
  'AuthController.staffInvitations': 'LEAVE',
  'AuthController.switchWorkspace': 'LEAVE',
  'HrAppController.start': 'SEND',
  'MyAttendanceController.now': 'SEND',
  'PunchesController.send': 'SEND',
  'PunchesController.sendPhoto': 'SEND',
};

type Constructor = new (...args: never[]) => unknown;

function controllerFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return controllerFiles(path);
    return name.endsWith('.controller.ts') ? [path] : [];
  });
}

const controllers = controllerFiles(join(__dirname, '..', '..')).flatMap((file) =>
  Object.values(require(file) as Record<string, unknown>)
    .filter((value): value is Constructor => typeof value === 'function')
    .filter((cls) => Reflect.getMetadata(PATH_METADATA, cls) !== undefined),
);

const routes = controllers.flatMap((cls) =>
  Object.getOwnPropertyNames(cls.prototype)
    .map((name) => ({ name, handler: cls.prototype[name] as object }))
    .filter(({ handler }) => typeof handler === 'function' && Reflect.getMetadata(METHOD_METADATA, handler) !== undefined)
    .map(({ name, handler }) => ({ route: `${cls.name}.${name}`, handler, cls })),
);

describe('routes open to staff logins', () => {
  it('reads every controller', () => {
    expect(routes.length).toBeGreaterThan(1000);
  });

  it('match the reviewed list exactly', () => {
    const open = routes.filter(({ handler }) => Reflect.getMetadata(ALLOW_STAFF_KEY, handler) === true).map(({ route }) => route);
    expect(open.sort()).toEqual(OPEN_TO_STAFF);
  });

  it('match the reviewed list for HR alone exactly, one by one', () => {
    expect(routes.filter(({ handler }) => Reflect.getMetadata(ALLOW_HR_ALONE_KEY, handler) === true).map(({ route }) => route).sort()).toEqual(OPEN_TO_HR_ALONE);
    expect(controllers.filter((cls) => Reflect.getMetadata(ALLOW_HR_ALONE_KEY, cls) !== undefined).map((cls) => cls.name)).toEqual([]);
  });

  it('that stay open after the last day match their own list exactly', () => {
    const marked = routes.flatMap(({ route, handler }) => (Reflect.hasMetadata(AFTER_LAST_DAY_KEY, handler) ? [[route, Reflect.getMetadata(AFTER_LAST_DAY_KEY, handler)]] : []));
    expect(Object.fromEntries(marked)).toEqual(OPEN_AFTER_LAST_DAY);
    expect(controllers.filter((cls) => Reflect.hasMetadata(AFTER_LAST_DAY_KEY, cls))).toEqual([]);
    expect(Object.keys(OPEN_AFTER_LAST_DAY).filter((route) => !OPEN_TO_STAFF.includes(route))).toEqual([]);
  });

  it('are marked one by one, never a whole controller', () => {
    expect(controllers.filter((cls) => Reflect.getMetadata(ALLOW_STAFF_KEY, cls) !== undefined).map((cls) => cls.name)).toEqual([]);
  });

  it('are not public, where the mark would mean nothing', () => {
    const both = routes.filter(({ handler, cls }) => Reflect.getMetadata(ALLOW_STAFF_KEY, handler) && (Reflect.getMetadata(IS_PUBLIC_KEY, handler) ?? Reflect.getMetadata(IS_PUBLIC_KEY, cls)));
    expect(both.map(({ route }) => route)).toEqual([]);
  });
});

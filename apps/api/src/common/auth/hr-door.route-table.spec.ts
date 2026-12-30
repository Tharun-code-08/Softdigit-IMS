import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { REQUIRES_MODULE_KEY } from '../config/requires-module.decorator';
import { PERMISSIONS_ANY_KEY } from '../decorators/require-any-permission.decorator';
import { PERMISSIONS_KEY } from '../decorators/require-permission.decorator';
import { HR_CODE_KEY, HR_PAGES_KEY } from './hr-door.guard';

type Controller = { name: string; prototype: Record<string, object> };

function controllerFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return controllerFiles(path);
    return name.endsWith('.controller.ts') ? [path] : [];
  });
}

const controllers = controllerFiles(join(__dirname, '..', '..'))
  .flatMap((file) => Object.values(require(file) as Record<string, unknown>))
  .filter((value): value is Controller => typeof value === 'function' && Reflect.getMetadata(PATH_METADATA, value) !== undefined);
const routes = controllers.flatMap((controller) =>
  Object.getOwnPropertyNames(controller.prototype)
    .map((name) => ({ name: `${controller.name}.${name}`, handler: controller.prototype[name] }))
    .filter(({ handler }) => typeof handler === 'function' && Reflect.getMetadata(METHOD_METADATA, handler) !== undefined)
    .map(({ name, handler }) => ({ name, path: [controller, handler].map((of) => Reflect.getMetadata(PATH_METADATA, of) as string).join('/'), read: (key: string) => Reflect.getMetadata(key, handler) ?? Reflect.getMetadata(key, controller) })),
);

/** What the HR app calls about the person, and about the requests that wait for them: these pages refuse the app. */
const isInApp = (path: string) => /^hr\/(me|team)(\/|$)/.test(path);

/** A new HR address that forgets the mark would open without two-step and without the lock. */
describe('the door of the HR pages', () => {
  it('stands before every address of the staff module, and every address that asks for a right to staff or pay', () => {
    const isHr = (read: (key: string) => unknown) => {
      const asked = [read(PERMISSIONS_KEY), read(PERMISSIONS_ANY_KEY)].flat().filter((permission): permission is string => typeof permission === 'string');
      return read(REQUIRES_MODULE_KEY) === 'employees' || asked.some((permission) => /^(employee|payroll):/.test(permission));
    };
    const open = routes.filter(({ path, read }) => !isInApp(path) && isHr(read) && read(HR_PAGES_KEY) !== true).map(({ name }) => name);
    expect(open).toEqual([]);
    expect(routes.filter(({ read }) => read(HR_PAGES_KEY) === true).length).toBeGreaterThan(30);
  });

  it('asks for a fresh code at exactly these addresses; a bank change asks in its service', () => {
    expect(routes.filter(({ read }) => read(HR_CODE_KEY) === true).map(({ name }) => name).sort()).toEqual([
      'AdvancesController.close',
      'AdvancesController.give',
      'AdvancesController.payBack',
      'AdvancesController.takeBack',
      'BankAccountsController.add',
      'BankAccountsController.takeBack',
      'BankController.answer',
      'BankController.release',
      'DuesController.file',
      'DuesController.listFile',
      'DuesController.pay',
      'DuesController.takeBack',
      'EmployeesController.reveal',
      'HiddenPayController.set',
      'HrDocumentsController.open',
      'HrRolesController.allowSalaries',
      'HrRolesController.give',
      'HrRolesController.invite',
      'JoinersLeaversController.file',
      'PayChangesController.confirm',
      'PayChangesController.refuse',
      'PayReportsController.costsFile',
      'PayReportsController.registerFile',
      'PaySetupController.start',
      'PaySetupController.takeBackStart',
      'PayrollController.approve',
      'PayrollController.exportRun',
      'PayrollController.pay',
      'RunPaymentsController.file',
      'RunPaymentsController.record',
      'RunPaymentsController.undo',
    ]);
  });

  it('never stands before a person and their own records in the HR app: the Owner and HR check in too', () => {
    const own = routes.filter(({ path }) => isInApp(path));
    expect(own.length).toBeGreaterThan(3);
    expect(own.filter(({ read }) => read(HR_PAGES_KEY)).map(({ name }) => name)).toEqual([]);
  });

  it('is known to the website for every address, which then forgets what it has loaded when HR is locked', () => {
    const file = readFileSync(join(__dirname, '..', '..', '..', '..', 'web', 'src', 'lib', 'hr-door.ts'), 'utf8');
    const known = new RegExp(/HR_ADDRESS = \/(.+)\/;/.exec(file)![1]);
    expect(routes.filter(({ path, read }) => read(HR_PAGES_KEY) === true && !known.test(`/${path}`)).map(({ name }) => name)).toEqual([]);
  });

  it('never stands before the addresses that open it', () => {
    expect(routes.filter(({ name, read }) => name.startsWith('HrAccessController.') && read(HR_PAGES_KEY)).map(({ name }) => name)).toEqual([]);
  });
});

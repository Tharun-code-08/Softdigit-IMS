import { describe, expect, it } from 'vitest';
import { readAddress } from './address';
import { askedText, EMPLOYEE_RULES, employeesExported, employeesFile, employeesParams, mayBeInvited, readRow, rowLines, rowMarks, type EmployeeRow } from './employee-list';

const ID = '3f2b8c1e-0a4d-4b7e-9c11-2d5e6f7a8b9c';
const row = (patch: Partial<EmployeeRow> = {}): EmployeeRow => ({
  id: 'e1', name: 'Asha Rao', employeeCode: 'EMP-00001', designation: 'Cashier', department: 'Sales', isActive: true, status: 'ACTIVE', payHidden: false, joiningDate: '2025-09-01', ...patch,
});

describe('the filters', () => {
  it('ask the server for active rows, and for everybody only when somebody chose it', () => {
    expect(employeesParams({})).toMatchObject({ state: 'active' });
    expect(employeesParams({ rows: 'all', search: 'asha' })).toMatchObject({ state: undefined, search: 'asha' });
    expect(employeesParams(readAddress({ status: 'ON_NOTICE', department: ID, shop: 'not a shop', rows: 'inactive' }, EMPLOYEE_RULES))).toEqual({ search: undefined, status: 'ON_NOTICE', departmentId: ID, shopId: undefined, state: 'inactive' });
  });

  it('are said in words', () => {
    expect(askedText({ search: 'asha' }, {})).toBeUndefined();
    expect(askedText({ status: 'ON_NOTICE', department: ID, shop: 's1', rows: 'inactive' }, { departments: [{ id: ID, name: 'Sales' }], shops: [{ id: 's1', name: 'Main shop' }] })).toBe('On notice. Sales. Main shop. Archived rows');
    // The lists of names are still loading.
    expect(askedText({ department: ID, shop: 's1' }, {})).toBe('One department. One shop');
  });
});

describe('a row', () => {
  it('has no more of the person than it shows', () => {
    const raw = { id: 'e1', name: 'Asha Rao', employeeCode: 'EMP-00001', designation: 'Cashier', department: { id: 'd1', name: 'Sales' }, isActive: true, status: 'ACTIVE', joiningDate: '2025-09-01T00:00:00.000Z', phone: '98000', email: 'asha@shop.test' };
    expect(readRow(raw)).toEqual(row());
  });

  it('says what the columns of the website say', () => {
    expect(rowLines(row())).toEqual(['EMP-00001 · Cashier · Sales', 'Joined 1 Sep 2025']);
    expect(rowLines(row({ designation: null, department: null, joiningDate: null }))).toEqual(['EMP-00001', 'Joining date not set']);
    expect(rowMarks(row(), undefined)).toEqual(['active']);
    expect(rowMarks(row({ status: 'EXITED', isActive: false, payHidden: true }), { state: 'JOINED', phoneWaiting: true })).toEqual(['exited', 'archived', 'pay-hidden', 'using', 'new-phone']);
  });

  it('can be invited while the person works here', () => {
    expect([row(), row({ status: 'ON_NOTICE' }), row({ status: 'EXITED' }), row({ isActive: false })].map(mayBeInvited)).toEqual([true, true, false, false]);
  });
});

describe('the file', () => {
  it('has the columns of the website', () => {
    expect(employeesFile([row(), row({ name: '=1+1', status: 'ON_NOTICE', isActive: false, department: null })]).content.slice(1).split('\r\n')).toEqual([
      'Employee number,Name,Department,Designation,Joining date,Status,Archived', 'EMP-00001,Asha Rao,Sales,Cashier,2025-09-01,Active,No', "EMP-00001,'=1+1,,Cashier,2025-09-01,On notice,Yes",
    ]);
  });

  it('is written down with what it holds, and a search only as one', () => {
    expect(employeesExported({ status: 'EXITED', department: ID }, 12)).toEqual({ path: '/employees/exported', body: { people: 12, filters: { departmentId: ID, status: 'EXITED', state: 'active', searched: false } } });
    expect(employeesExported({ search: 'asha', rows: 'all' }, 1).body.filters).toMatchObject({ state: 'all', searched: true });
    expect(employeesExported({ shop: 's1' }, 3).body.filters.searched).toBe(true);
  });
});

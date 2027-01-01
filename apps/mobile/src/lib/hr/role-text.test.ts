import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { inviteBody, inviteProblems, EMPTY_INVITE, memberProblem, RECORD_CHOICES } from './role-invite';
import { approvalSentence, hasMarks, personView, rightsText, roleLine, roleName, ROLE_QUESTIONS, ROLE_RIGHTS, ROLES_TEXT, salaryText, STEP_LABEL, toDo } from './role-text';
import type { HrRolePerson } from './role-types';

const person = (patch: Partial<HrRolePerson> = {}): HrRolePerson => ({
  userId: 'u2', name: 'Meena', email: 'meena@x.test', role: 'SALES', active: true, isHr: false, seesSalaries: false, seesBankNumbers: false, salaryRule: 'ROLE', canBeHr: true, canSeeSalaries: false, problem: null,
  employee: { id: 'e2', name: 'Meena' }, ...patch,
});
const owner = person({ role: 'OWNER', seesSalaries: true, seesBankNumbers: true, canBeHr: false, employee: null });
const ravi = person({ name: 'Ravi', isHr: true, seesSalaries: true, seesBankNumbers: true, employee: null });
const problem = { code: 'HR_NEEDS_OWN_PASSWORD', message: 'From the server' };

describe('what the Owner can do about somebody', () => {
  it('has the steps that make sense', () => {
    expect(personView(owner, [], true)).toEqual({ waits: null, paused: null, hasNoRecord: false, steps: [] });
    // Whoever works for HR sees salaries, so only the role can be taken.
    expect(personView(ravi, [], true)).toEqual({ waits: null, paused: null, hasNoRecord: true, steps: ['take'] });
    expect(personView(person(), [], true).steps).toEqual(['give']);
    expect(personView(person({ role: 'ACCOUNTANT', seesSalaries: true, canSeeSalaries: true }), ['payroll:read'], true).steps).toEqual(['give', 'salaries/refuse']);
    expect(personView(person({ role: 'ADMIN', canSeeSalaries: true }), [], true).steps).toEqual(['give', 'salaries/allow']);
  });

  it('is only to take away without an HR role, or after the plan has ended', () => {
    expect(personView(person({ role: 'ACCOUNTANT', seesSalaries: true, canSeeSalaries: true }), [], false).steps).toEqual(['salaries/refuse']);
    expect(personView(person({ problem }), ['attendance:private'], false)).toEqual({ waits: null, paused: null, hasNoRecord: false, steps: [] });
  });

  it('gives nothing before the person has done their part, and says what that is', () => {
    expect(personView(person({ problem }), [], true)).toMatchObject({ waits: { title: 'Not ready for HR or salaries yet' }, steps: [] });
    expect(personView({ ...ravi, problem }, [], true)).toMatchObject({ waits: { title: 'HR does not open for them yet' }, steps: ['take'] });
    expect([toDo(problem), toDo({ code: 'NEW', message: 'From the server' })]).toEqual([expect.stringMatching(/^They have to choose their own password/), 'From the server']);
  });

  it('gives nothing to a paused login, and says where it is opened again', () => {
    expect(personView(person({ active: false }), [], true)).toMatchObject({ paused: expect.stringContaining('under Users'), steps: [] });
    expect(personView(person({ active: false, role: 'STAFF' }), [], true).paused).toContain('under Login and phones');
    expect(personView({ ...ravi, active: false }, [], true)).toMatchObject({ paused: null, steps: ['take'] });
  });

  it('leads to the page also without an HR role, while there is something to take away', () => {
    expect([hasMarks(undefined), hasMarks({ people: [person()] }), hasMarks({ people: [person({ salaryRule: 'NO' })] }), hasMarks({ people: [], invitations: [{ id: 'i1', email: 'a@x.test', name: null, invitedAt: '', expiresAt: '', employee: null }] })]).toEqual([false, false, true, true]);
  });
});

describe('the words', () => {
  it('say who sees salaries, and why', () => {
    expect([owner, ravi, person(), person({ salaryRule: 'NO', seesBankNumbers: true }), person({ seesSalaries: true, salaryRule: 'YES' }), person({ seesSalaries: true })].map(salaryText)).toEqual([
      'The Owner sees everything in HR.', 'Sees salaries and bank numbers, because they work for HR.', 'Sees no salaries.', 'Sees no salaries, because you said no. The role lets them see bank numbers.',
      'Sees salaries, because you allowed it.', 'Sees salaries, because the role allows it.',
    ]);
  });

  it('name the role and the email', () => {
    expect([roleLine(person()), roleLine(person({ role: 'STAFF', email: null })), roleLine(person({ problem: { code: 'HR_NEEDS_EMAIL', message: '' } }))]).toEqual(['Sales · meena@x.test', 'Staff login · No email address', 'Sales · No email address']);
    expect([roleName('VIEWER'), roleName('FLOOR_LEAD')]).toEqual(['Viewer / auditor', 'floor lead']);
    expect(rightsText(['payroll:read', 'employee:write'])).toBe('Staff pages · See salaries');
  });

  it('say who approves a payroll run', () => {
    const setting = (value: string) => [{ key: 'PAYROLL_APPROVAL' as const, now: { id: null, value, text: '', from: null, by: null, reason: null } }];
    expect([approvalSentence([], false), approvalSentence(setting('HR'), false), approvalSentence(setting('OWNER'), false)]).toEqual([
      'Only you can approve a payroll run.', 'They can also approve a payroll run without the pay of anybody in HR.', 'Only you can approve a payroll run, unless you choose otherwise on Pay setup.',
    ]);
    expect([approvalSentence(undefined, false), approvalSentence(undefined, true)]).toEqual(['Loading who can approve a payroll run.', 'Who can approve a payroll run did not load. Look on Pay setup first.']);
  });
});

describe('an invitation', () => {
  const asha = { id: 'e1', name: 'Asha Rao', employeeCode: 'EMP-00001' };

  it('needs an email, and an answer about the staff record', () => {
    expect(inviteProblems(EMPTY_INVITE)).toEqual({ email: 'Type their email address', record: 'Say whether they are in the staff list' });
    expect(inviteProblems({ ...EMPTY_INVITE, email: 'a@x.test', record: 'listed' })).toEqual({ employee: 'Choose their staff record' });
    expect(inviteProblems({ ...EMPTY_INVITE, email: ' a@x.test ', record: 'none' })).toEqual({});
  });

  it('always says whether there is a staff record', () => {
    expect(inviteBody({ email: ' a@x.test ', name: ' Asha ', record: 'listed', employee: asha })).toEqual({ email: 'a@x.test', name: 'Asha', employeeId: 'e1' });
    // Somebody was chosen before the answer became another one.
    expect(inviteBody({ email: 'a@x.test', name: '', record: 'none', employee: asha })).toEqual({ email: 'a@x.test', employeeId: null });
  });

  it('to somebody with a login here says who that is', () => {
    const taken = { response: { status: 409, data: { success: false, error: { code: 'ALREADY_MEMBER', message: 'Ask the Owner.' } } } };
    const about = (found: HrRolePerson) => memberProblem(taken, [found], 'MEENA@x.test ');
    expect([about({ ...ravi, email: 'meena@x.test' }), about({ ...owner }), about(person({ role: 'VENDOR', canBeHr: false })), about(person())]).toEqual([
      'They already work for HR here.', 'This is the login of an Owner, who sees everything in HR already.', 'Somebody with the role Vendor / supplier cannot work for HR.',
      'This person already has a login in your company. Close this window and give them the HR role in the list of people.',
    ]);
    expect(memberProblem(new Error('x'), [], 'a@x.test')).toBeNull();
  });
});

it('the page and its windows have the words of the website', () => {
  const read = (file: string) => readFileSync(path.resolve(__dirname, '../../../../web/src', file), 'utf8');
  const website = ['features/hr/roles/RolesPage.tsx', 'features/hr/roles/HrInvitations.tsx', 'features/hr/roles/roles-text.ts', 'features/hr/roles/use-approval-sentence.ts', 'lib/roles.ts'].map(read).join('\n');
  const questions = Object.values(ROLE_QUESTIONS).flatMap((question) => [question.confirm, question.done, question.text(person({ role: 'STAFF' }), [], ''), question.text(person(), ['payroll:read', 'payroll:manage'], '')]);
  const sentences = [
    ...Object.values(ROLES_TEXT), ...Object.values(STEP_LABEL), ...ROLE_RIGHTS.map(({ label }) => label), ...RECORD_CHOICES.map(({ title }) => title), ...questions.map((words) => words.trim()),
    ...['HR_NEEDS_OWN_PASSWORD', 'HR_NEEDS_TWO_STEP', 'HR_NEEDS_NEW_TWO_STEP'].map((code) => toDo({ code, message: '' })),
    ...['OWNER', 'ADMIN', 'INVENTORY_MANAGER', 'PURCHASE_MANAGER', 'SALES', 'EMPLOYEE', 'VIEWER', 'VENDOR', 'SHOP_USER', 'ACCOUNTANT'].map((role) => `${role}: '${roleName(role)}'`),
  ];
  expect(sentences.filter((words) => !website.includes(words))).toEqual([]);
  expect(Object.values(ROLE_QUESTIONS).map(({ title }) => title('${name}')).filter((title) => !website.includes(title))).toEqual([]);
});

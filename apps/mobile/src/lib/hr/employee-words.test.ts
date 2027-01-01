import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { EMPLOYEE_LABELS, FORM_TEXT } from './employee-form-text';
import { EXPORT_HEADERS, INVITE_LIMIT, ROWS } from './employee-list';
import { OWN_JOB_NOTE, PAY_HIDDEN_NOTE } from './employee-record';
import { EMPLOYEE_STATUS, EMPLOYEE_STATUSES, GENDERS, OTHER_IDS, PAY_TYPES } from './employee-status';
import { JOB_FIELD, JOB_FIELDS } from './job-text';
import { APP_ACCESS, approvalText, HIDDEN_LOGIN, INVITE_LABEL, INVITED_ONE, LOGIN_QUESTIONS, NO_MESSAGE_SENT, NO_PHONE, NUMBER_UPDATED, OWN_LOGIN, PROBLEM_TEXT } from './login-text';

/** The website's files are read as text: they use its own `@/` names, which lead elsewhere here. */
const website = (file: string) => readFileSync(path.resolve(__dirname, '../../../../web/src', file), 'utf8').replace(/\r/g, '');
const labels = (list: readonly { label: string }[]) => list.map(({ label }) => label);
const questions = Object.values(LOGIN_QUESTIONS);

describe('staff records have the words of the website', () => {
  it.each<[string, string[]]>([
    ['features/hr/employees/EmployeesPage.tsx', [...labels(ROWS), ...EXPORT_HEADERS]],
    ['features/hr/employees/employee-status.ts', [...labels(EMPLOYEE_STATUSES), ...Object.values(EMPLOYEE_STATUS), ...GENDERS, ...OTHER_IDS, ...labels(PAY_TYPES)]],
    ['features/hr/employees/app-access.ts', [...Object.values(APP_ACCESS), ...Object.values(PROBLEM_TEXT)]],
    ['features/hr/employees/form-link.ts', [PAY_HIDDEN_NOTE]],
    ['features/hr/employees/LoginPanel.tsx', [...questions.flatMap(({ text, confirm, done }) => [text, confirm, done]), ...Object.values(INVITE_LABEL).filter((label) => label !== undefined), OWN_LOGIN, HIDDEN_LOGIN, INVITED_ONE, NUMBER_UPDATED]],
    ['features/hr/job/job-text.ts', Object.values(JOB_FIELD)],
    ['hooks/use-employee-job.ts', [...JOB_FIELDS]],
  ])('from %s', (file, words) => {
    const text = website(file);
    expect(words.filter((word) => !text.includes(`'${word}'`))).toEqual([]);
  });

  it('in the questions about a login, round the name', () => {
    const text = website('features/hr/employees/LoginPanel.tsx');
    expect(questions.map(({ title: [before, after] }) => `\`${before}\${name}${after}\``).filter((title) => !text.includes(title))).toEqual([]);
  });

  it('in the form', () => {
    const text = `${website('features/hr/employees/EmployeeFormPage.tsx')}\n${website('features/hr/employees/NumberField.tsx')}`;
    expect(Object.values(EMPLOYEE_LABELS).filter((label) => !text.includes(`label="${label}"`))).toEqual([]);
    expect(Object.values(FORM_TEXT).filter((words) => !text.includes(words))).toEqual([]);
  });

  it('about phones, the invitation and the own record', () => {
    const panel = website('features/hr/employees/PhonesPanel.tsx');
    const who = { mayApprove: false, ownerApproves: false, hasHrRole: false };
    expect([NO_PHONE, approvalText('', who), approvalText('', { ...who, hasHrRole: true }), approvalText('', { ...who, ownerApproves: true })].filter((words) => !panel.includes(words))).toEqual([]);
    const invite = website('features/hr/employees/InviteDialog.tsx');
    expect(invite).toContain(NO_MESSAGE_SENT);
    expect(invite).toContain(`INVITE_LIMIT = ${INVITE_LIMIT};`);
    expect(website('features/hr/job/JobHistoryTab.tsx')).toContain(OWN_JOB_NOTE);
  });
});

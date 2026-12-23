import { beforeEach, describe, expect, it } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { latency } from './api/hr-api';
import { resetSample, type SampleName } from './api/sample-server';
import { HrApp } from './HrApp';

function open(path: string, sample: SampleName = 'default') {
  resetSample(sample);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <Routes><Route path="/hr/*" element={<HrApp />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}
const title = (name: string) => screen.findByRole('heading', { level: 1, name });
const button = (name: string | RegExp) => screen.findByRole('button', { name });

beforeEach(() => { latency.save = 0; });

describe('every page opens', () => {
  it.each([
    ['/hr', 'Good morning, Suganya'],
    ['/hr/employees', 'Employees'],
    ['/hr/employees/new', 'New employee'],
    ['/hr/attendance', 'Attendance'],
    ['/hr/attendance/month', 'December 2026'],
    ['/hr/attendance/selfies', 'Selfie check'],
    ['/hr/roster', 'Roster'],
    ['/hr/roster/shifts', 'Shifts'],
    ['/hr/roster/holidays', 'Holidays'],
    ['/hr/roster/shops', 'Shops and check-in rules'],
    ['/hr/leave', 'Leave requests'],
    ['/hr/leave/calendar', 'Leave calendar'],
    ['/hr/leave/types', 'Leave types'],
    ['/hr/leave/permission', 'Permission'],
    ['/hr/approvals', 'Approvals'],
    ['/hr/payroll', 'Payroll'],
    ['/hr/payroll/runs/2026-11', 'November 2026'],
    ['/hr/payroll/structures', 'Pay structures'],
    ['/hr/payroll/components', 'Components'],
    ['/hr/settings', 'HR parts'],
    ['/hr/settings/roles', 'Roles'],
  ])('%s', async (path, name) => {
    open(path);
    expect(await title(name)).toBeInTheDocument();
  });

  it('an address that is not a page leads back to the dashboard', async () => {
    open('/hr/nowhere');
    expect(await screen.findByRole('link', { name: 'Open the dashboard' })).toHaveAttribute('href', '/hr');
  });
});

describe('approvals', () => {
  it('approving says so only after the server has answered, and the count drops', async () => {
    const user = open('/hr/approvals');
    expect(await screen.findByLabelText('4 waiting')).toBeInTheDocument();
    await user.click(await button(/^Approve Priya/));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Approve' }));
    expect(await screen.findByText(/Priya Raman has been told/)).toBeInTheDocument();
    expect(await screen.findByText('3', { selector: '[aria-label="3 waiting"]' })).toBeInTheDocument();
  });

  it('rejecting needs a reason', async () => {
    const user = open('/hr/approvals');
    await user.click(await button(/^Reject Priya/));
    const dialog = within(await screen.findByRole('dialog'));
    const reason = await dialog.findByLabelText('Reason');
    const reject = dialog.getByRole('button', { name: 'Reject request' });
    await user.click(reject);
    expect(await dialog.findByText('Write a reason. Priya will read it.')).toBeInTheDocument();
    expect(reject).toBeDisabled();
    await user.type(reason, 'Two people are already away');
    await user.click(reject);
    expect(await screen.findByText('Rejected')).toBeInTheDocument();
  });
});

describe('payroll', () => {
  it('goes from draft to paid, one step at a time', async () => {
    const user = open('/hr/payroll/runs/2026-12');
    await user.click(await button('Build payslips'));
    expect(await screen.findByText('2 people were skipped: no pay structure')).toBeInTheDocument();
    await user.click(await button('Send for review'));
    await user.click(await button('Approve'));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Approve' }));
    expect(await screen.findByText('Payroll approved')).toBeInTheDocument();
    await user.click(await button('Done'));
    await user.click(await button('Pay the run'));
    const dialog = within(await screen.findByRole('dialog'));
    await user.click(dialog.getByRole('button', { name: 'Record payment' }));
    expect(await dialog.findByText('Enter the payment reference.')).toBeInTheDocument();
    await user.type(dialog.getByLabelText('Payment reference'), 'NEFT-TEST-1');
    await user.click(dialog.getByRole('button', { name: 'Record payment' }));
    expect(await screen.findByText(/Reference NEFT-TEST-1/)).toBeInTheDocument();
  });

  it('someone without the permission sees the run but cannot approve it', async () => {
    open('/hr/payroll/runs/2026-12', 'payroll-no-approval');
    expect(await screen.findByText('You can see this run but not approve it')).toBeInTheDocument();
    expect(await button('Approve')).toBeDisabled();
  });

  it('a month cannot have two runs', async () => {
    open('/hr/payroll?start=2026-11');
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText('November 2026 already has a run')).toBeInTheDocument();
    expect(dialog.getByRole('button', { name: 'Start the run' })).toBeDisabled();
  });
});

describe('attendance and employees', () => {
  it('entering by hand marks a check-out before the check-in', async () => {
    const user = open('/hr/attendance?hand=EMP-00012');
    const dialog = within(await screen.findByRole('dialog'));
    const out = dialog.getByLabelText('Check-out time');
    await user.clear(out);
    await user.type(out, '08:30');
    await user.click(dialog.getByLabelText('Reason'));
    expect(await dialog.findByText('Choose a time after 09:00.')).toBeInTheDocument();
  });

  it('a new employee needs a name, then gets the next number', async () => {
    const user = open('/hr/employees/new');
    await user.click(await button('Save employee'));
    expect(await screen.findByText('Enter the employee’s full name.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Full name'), 'Divya Shankar');
    await user.click(await button('Save employee'));
    const dialog = within(await screen.findByRole('dialog', { name: 'Employee saved' }));
    expect(dialog.getByText('EMP-00015')).toBeInTheDocument();
    await user.click(dialog.getByRole('button', { name: 'Open their page' }));
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Divya Shankar' })).toBeInTheDocument());
  });

  it('a search without a match can be cleared', async () => {
    const user = open('/hr/employees?q=zzz');
    await user.click(await button(/^Clear/));
    expect(await screen.findByText('Priya Raman')).toBeInTheDocument();
  });
});

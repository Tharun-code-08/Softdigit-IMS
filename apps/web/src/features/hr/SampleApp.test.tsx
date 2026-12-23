import { beforeEach, describe, expect, it } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { latency } from './api/hr-api';
import { resetSample, type SampleName } from './api/sample-server';
import { SampleApp } from './SampleApp';

function open(path: string, sample: SampleName = 'default') {
  resetSample(sample);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <Routes><Route path="/hr/*" element={<SampleApp />} /></Routes>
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

describe('attendance', () => {
  it('entering by hand marks a check-out before the check-in', async () => {
    const user = open('/hr/attendance?hand=EMP-00012');
    const dialog = within(await screen.findByRole('dialog'));
    const out = dialog.getByLabelText('Check-out time');
    await user.clear(out);
    await user.type(out, '08:30');
    await user.click(dialog.getByLabelText('Reason'));
    expect(await dialog.findByText('Choose a time after 09:00.')).toBeInTheDocument();
  });
});

import { beforeEach, describe, expect, it } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { latency } from '../api/hr-api';
import { TODAY } from '../data/sample';
import * as server from './job-stand-in';
import { lastDayEffects } from './job-text';
import { JobHistoryTab } from './JobHistoryTab';

const PRIYA = 'EMP-00011';
const LAKSHMI = 'EMP-00002';

function open(employeeId = PRIYA, name = 'Priya Raman') {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter><JobHistoryTab employeeId={employeeId} name={name} today={TODAY} /></MemoryRouter>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}
const button = (name: string | RegExp) => screen.findByRole('button', { name });
const dialog = async () => within(await screen.findByRole('dialog'));
const day = (box: HTMLElement, value: string) => fireEvent.change(box, { target: { value } });

beforeEach(() => { latency.save = 0; server.resetJobs(); });

describe('job history', () => {
  it('shows every line with its state, newest first', async () => {
    open();
    const lines = (await screen.findAllByRole('heading', { level: 3 })).map((line) => line.textContent);
    expect(lines).toHaveLength(3);
    expect(lines[0]).toMatch(/^From .*2027/);
    expect(lines[2]).toMatch(/^Since joining/);
    expect(screen.getByText('Upcoming')).toBeInTheDocument();
    expect(screen.getByText('Current')).toBeInTheDocument();
    expect(screen.getByText('Ended')).toBeInTheDocument();
    expect(screen.getByText(/before: Sales Trainee/)).toBeInTheDocument();
  });

  it('a change needs a reason and something that changes', async () => {
    const user = open();
    await user.click(await button('Change the job'));
    const box = await dialog();
    await user.click(box.getByRole('button', { name: 'Save' }));
    expect(await box.findByText('Change at least one field.')).toBeInTheDocument();
    expect(box.getByText('Write why. The reason stands in the job history.')).toBeInTheDocument();
  });

  it('a change keeps the later line', async () => {
    const user = open();
    await user.click(await button('Change the job'));
    const box = await dialog();
    const designation = box.getByLabelText('Designation');
    await user.clear(designation);
    await user.click(designation);
    await user.paste('Senior Sales Associate');
    await user.click(box.getByLabelText('Reason'));
    await user.paste('Promoted');
    await user.click(box.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/Promoted/)).toBeInTheDocument();
    const [coming, current] = server.job(PRIYA).lines;
    expect(current).toMatchObject({ state: 'CURRENT', from: TODAY, designation: 'Senior Sales Associate', changed: ['designation'] });
    // The coming line only moves the department, so it takes the new designation over.
    expect(coming).toMatchObject({ designation: 'Senior Sales Associate', department: { name: 'Accounts' }, changed: ['department'] });
  });

  it('a coming change can be taken back', async () => {
    const user = open();
    await user.click(await button(/^Take back the change from/));
    await user.click((await dialog()).getByRole('button', { name: 'Take it back' }));
    await waitFor(() => expect(screen.queryByText('Upcoming')).not.toBeInTheDocument());
    expect(server.job(PRIYA).lines.map((line) => line.state)).toEqual(['CURRENT', 'PAST']);
  });

  it('two people cannot report to each other, now or later', () => {
    expect(() => server.changeJob(LAKSHMI, { from: TODAY, reason: 'x', managerId: PRIYA })).toThrow(/cannot report to each other/);
    server.changeJob(PRIYA, { from: '2027-01-10', reason: 'x', managerId: null });
    expect(() => server.changeJob(LAKSHMI, { from: TODAY, reason: 'x', managerId: PRIYA })).toThrow();
    expect(server.changeJob(LAKSHMI, { from: '2027-01-10', reason: 'x', managerId: PRIYA }).lines[0].manager?.id).toBe(PRIYA);
  });
});

it('a change that somebody else overtook is refused, and the window says so', async () => {
  const user = open();
  await user.click(await button('Change the job'));
  const box = await dialog();
  server.changeJob(PRIYA, { from: TODAY, reason: 'Meanwhile', designation: 'Cashier' });
  fireEvent.change(box.getByLabelText('Designation'), { target: { value: 'Manager' } });
  fireEvent.change(box.getByLabelText('Reason'), { target: { value: 'Promoted' } });
  await user.click(box.getByRole('button', { name: 'Save' }));
  expect(await box.findByText(/in the meantime/)).toBeInTheDocument();
  expect(server.job(PRIYA).lines.find((line) => line.state === 'CURRENT')?.designation).toBe('Cashier');
});

it('says that a paid month is not corrected, for the old day as for the new one', () => {
  const left = { ...server.job(PRIYA), lastDay: { day: '2026-11-30', kind: 'RESIGNED' as const, reason: null, by: null, at: TODAY, loginSendsUntil: null, loginClosedAt: null } };
  expect(lastDayEffects({ name: 'Priya', day: '2026-12-31', today: TODAY, job: left }).join()).toMatch(/already paid/);
  expect(lastDayEffects({ name: 'Priya', day: '2026-12-31', today: TODAY, job: server.job(PRIYA) }).join()).not.toMatch(/already paid/);
});

describe('last day', () => {
  it('says what happens next, and asks for a reason when somebody is dismissed', async () => {
    const user = open(LAKSHMI, 'Lakshmi Narayanan');
    await user.click(await button('Enter the last day'));
    const box = await dialog();
    day(box.getByLabelText('Last working day'), '2026-12-31');
    expect(box.getByText(/people report to Lakshmi Narayanan/)).toBeInTheDocument();
    expect(box.getByText(/last wages are due within two working days/)).toBeInTheDocument();
    await user.click(box.getByRole('button', { name: 'Save last day' }));
    expect(await box.findByText('Choose how the job ends.')).toBeInTheDocument();
  });

  it('names the coming job change that goes', () => {
    const effects = lastDayEffects({ name: 'Priya', day: '2026-12-31', today: TODAY, job: server.job(PRIYA) });
    expect(effects.some((text) => /The job change from .*2027 is taken back/.test(text))).toBe(true);
    server.setLastDay(PRIYA, { day: '2026-12-31', kind: 'RESIGNED' });
    expect(server.job(PRIYA).lines).toHaveLength(2);
  });

  it('is taken back with a reason', async () => {
    const user = open('EMP-00003', 'Sangeetha Balasubramaniam');
    await user.click(await button('Take back the last day'));
    const box = await dialog();
    await user.click(box.getByRole('button', { name: 'Take it back' }));
    expect(await box.findByText('Write why.')).toBeInTheDocument();
    await user.type(box.getByLabelText('Reason'), 'Stays after all');
    await user.click(box.getByRole('button', { name: 'Take it back' }));
    expect(await button('Enter the last day')).toBeInTheDocument();
    expect(server.job('EMP-00003').lastDay).toBeNull();
  });
});

describe('joining day', () => {
  it('cannot move past a job change, and the refusal stands at the field', async () => {
    const user = open();
    await user.click(await button('Change the joining day'));
    const box = await dialog();
    day(box.getByLabelText('Joining day'), '2025-06-01');
    await user.type(box.getByLabelText('Reason'), 'Typed wrong');
    await user.click(box.getByRole('button', { name: 'Save' }));
    expect(await box.findByText(/The job changed on/)).toBeInTheDocument();
    expect(server.job(PRIYA).joiningDay).toBe('2024-03-04');
  });
});

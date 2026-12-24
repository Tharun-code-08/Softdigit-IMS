import { beforeEach, describe, expect, it } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { resetSetup, setupList } from './setup-stand-in';
import { summaryOf, titleOf } from './setup-text';
import { SetupListPage } from './SetupListPage';

function open() {
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><SetupListPage /></MemoryRouter></QueryClientProvider>);
  return userEvent.setup();
}

beforeEach(() => resetSetup());

describe('the setup list', () => {
  it('shows each line with its state in words, and leads to the page where it is entered', async () => {
    open();
    const location = await screen.findByRole('link', { name: /Location of each shop/ });
    expect(location).toHaveAttribute('href', '/hr/roster/shops');
    expect(within(location).getByText('Missing')).toBeInTheDocument();
    expect(within(location).getByText('T. Nagar shop has no location.')).toBeInTheDocument();
    expect(within(screen.getByRole('link', { name: /Mobile numbers/ })).getByText('Worth a look')).toBeInTheDocument();
    expect(within(screen.getByRole('link', { name: /^Shifts/ })).getByText('Done')).toBeInTheDocument();
  });

  it('has nothing to tick or switch', async () => {
    open();
    await screen.findByText('3 things are missing');
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('switch')).not.toBeInTheDocument();
  });

  it('can leave out what is done, and keeps the count of the whole group', async () => {
    const user = open();
    await user.click(await screen.findByRole('button', { name: 'Still open' }));
    expect(screen.queryByRole('link', { name: /Joining days/ })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Last days/ })).toBeInTheDocument();
    expect(screen.getByText('4 of 10 done')).toBeInTheDocument();
  });

  it('leaves out a group whose part is not switched on', async () => {
    resetSetup('people-only');
    open();
    expect(await screen.findByRole('heading', { name: 'People' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Attendance' })).not.toBeInTheDocument();
  });

  it('says so when everything is done', async () => {
    resetSetup('done');
    const user = open();
    expect(await screen.findByText('Everything is done')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Still open' }));
    expect(screen.getByText('Nothing is open')).toBeInTheDocument();
  });
});

it('counts what is missing apart from what is only worth a look', () => {
  const [first] = setupList();
  expect(summaryOf([{ ...first, state: 'LOOK' }])).toEqual({ tone: 'success', title: 'Nothing is missing', message: '1 line is worth a look, but stops nothing.' });
  expect(summaryOf([{ ...first, state: 'MISSING' }, { ...first, state: 'LOOK' }])).toMatchObject({ title: '1 thing is missing', message: '1 more is worth a look, but stops nothing.' });
});

it('shows a line it does not know with the sentence of the server', () => {
  expect(titleOf({ key: 'newLine', group: 'PEOPLE', state: 'LOOK', count: 1, text: 'Something new.', to: '/hr' })).toBe('Something new.');
});

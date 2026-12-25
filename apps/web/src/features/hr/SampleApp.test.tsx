import { beforeEach, expect, it } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { resetSample } from './api/sample-server';
import { SampleApp } from './SampleApp';

function open(path: string) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <Routes><Route path="/hr/*" element={<SampleApp />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => { resetSample(); });

it('opens the page "Permission"', async () => {
  open('/hr/leave/permission');
  expect(await screen.findByRole('heading', { level: 1, name: 'Permission' })).toBeInTheDocument();
  expect((await screen.findAllByText('Priya Raman')).length).toBeGreaterThan(0);
});

it('an address that is not a page leads back to one that is', async () => {
  open('/hr/nowhere');
  expect(await screen.findByRole('link', { name: 'Open the permission page' })).toHaveAttribute('href', '/hr/leave/permission');
});

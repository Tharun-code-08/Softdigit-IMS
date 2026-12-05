import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { useSupportStore } from '@/lib/support-store';
import { OpenSupportRoute } from './OpenSupportRoute';

describe('/support (where a "SoftDigit support replied" notification points)', () => {
  afterEach(() => useSupportStore.setState({ open: false }));

  it('opens the support panel over Help & Support', async () => {
    render(
      <MemoryRouter initialEntries={['/support']}>
        <Routes>
          <Route path="/support" element={<OpenSupportRoute />} />
          <Route path="/help" element={<p>Help page</p>} />
        </Routes>
      </MemoryRouter>,
    );
    expect(await screen.findByText('Help page')).toBeInTheDocument();
    expect(useSupportStore.getState().open).toBe(true);
  });
});

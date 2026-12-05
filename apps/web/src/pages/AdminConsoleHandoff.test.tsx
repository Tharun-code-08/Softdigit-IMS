import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AdminConsoleHandoff } from './AdminConsoleHandoff';

describe('AdminConsoleHandoff', () => {
  const replace = vi.fn();
  const realLocation = window.location;

  beforeEach(() => {
    sessionStorage.clear();
    replace.mockReset();
    Object.defineProperty(window, 'location', { configurable: true, value: { ...realLocation, replace } });
  });
  afterEach(() => {
    Object.defineProperty(window, 'location', { configurable: true, value: realLocation });
  });

  it('loads /admin/ from the server, where the console is installed', () => {
    render(<MemoryRouter><AdminConsoleHandoff /></MemoryRouter>);
    expect(replace).toHaveBeenCalledWith('/admin/');
  });

  it('stops instead of reloading forever when the server answers with this app again', () => {
    sessionStorage.setItem('softdigit-admin-handoff', String(Date.now() - 1_000));
    render(<MemoryRouter><AdminConsoleHandoff /></MemoryRouter>);
    expect(replace).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: /admin console isn’t available/ })).toBeInTheDocument();
  });

  it('tries again once the last attempt is old', () => {
    sessionStorage.setItem('softdigit-admin-handoff', String(Date.now() - 60_000));
    render(<MemoryRouter><AdminConsoleHandoff /></MemoryRouter>);
    expect(replace).toHaveBeenCalledWith('/admin/');
  });
});

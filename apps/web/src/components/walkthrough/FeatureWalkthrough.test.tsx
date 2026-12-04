import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { FeatureWalkthrough } from './FeatureWalkthrough';
import { WALKTHROUGH_STEPS, markWalkthroughSeen, stepsFor, useWalkthroughStore, walkthroughSeen } from '@/lib/walkthrough';

const state = { role: 'OWNER', id: 'u1' };
vi.mock('@/hooks/use-me-config', () => ({ useMeConfig: () => null }));
vi.mock('@/store/authStore', () => ({
  useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: state.id, name: 'Owner', role: state.role, permissions: [] } }),
}));

function sidebarEntry(navId: string, rect: Partial<DOMRect>) {
  const el = document.createElement('a');
  el.setAttribute('data-nav-id', navId);
  el.getBoundingClientRect = () => ({ top: 100, left: 10, width: 200, height: 40, right: 210, bottom: 140, x: 10, y: 100, toJSON: () => ({}), ...rect }) as DOMRect;
  document.body.appendChild(el);
  return el;
}

const dialog = () => screen.getByRole('dialog');
const next = () => fireEvent.click(screen.getByRole('button', { name: /^(Next|Finish)$/ }));

describe('FeatureWalkthrough', () => {
  beforeEach(() => {
    localStorage.clear();
    state.role = 'OWNER';
    state.id = 'u1';
    useWalkthroughStore.setState({ open: false, index: 0 });
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('opens by itself the first time, with Skip and Next', () => {
    render(<FeatureWalkthrough />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(700); });
    expect(dialog()).toHaveTextContent('Welcome to SoftdigitIMS');
    expect(screen.getByRole('button', { name: 'Skip' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeInTheDocument();
    expect(dialog()).toHaveTextContent(`Step 1 of ${WALKTHROUGH_STEPS.length}`);
  });

  it('does not open again once seen', () => {
    markWalkthroughSeen('u1');
    render(<FeatureWalkthrough />);
    act(() => { vi.advanceTimersByTime(2000); });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('walks through every feature with Next and ends with Finish, then remembers it', () => {
    render(<FeatureWalkthrough />);
    act(() => { useWalkthroughStore.getState().start(); });
    const titles: string[] = [];
    for (let i = 0; i < WALKTHROUGH_STEPS.length; i += 1) {
      titles.push(screen.getByRole('heading').textContent ?? '');
      if (i === WALKTHROUGH_STEPS.length - 1) expect(screen.getByRole('button', { name: 'Finish' })).toBeInTheDocument();
      next();
    }
    expect(titles).toEqual(['Welcome to SoftdigitIMS', 'Home', 'Products', 'Stock', 'Buying', 'Selling', 'People', 'Reports and other apps', 'More tools', 'Help and Settings', 'Ask AI']);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(walkthroughSeen('u1')).toBe(true);
  });

  it('Skip closes the tour and remembers it', () => {
    render(<FeatureWalkthrough />);
    act(() => { useWalkthroughStore.getState().start(); });
    next();
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(walkthroughSeen('u1')).toBe(true);
  });

  it('Escape skips too', () => {
    render(<FeatureWalkthrough />);
    act(() => { useWalkthroughStore.getState().start(); });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(walkthroughSeen('u1')).toBe(true);
  });

  it('highlights the sidebar entry of the step and places the card beside it', () => {
    sidebarEntry('home', {});
    render(<FeatureWalkthrough />);
    act(() => { useWalkthroughStore.getState().start(); });
    expect(screen.queryByTestId('walkthrough-spotlight')).not.toBeInTheDocument(); // welcome: centred
    next();
    const spot = screen.getByTestId('walkthrough-spotlight');
    expect(spot.style.top).toBe('94px');
    expect(spot.style.width).toBe('212px');
    expect(dialog().style.left).toBe(`${210 + 14}px`);
  });

  it('shows a centred card when the step’s element is not on screen (mobile drawer closed)', () => {
    sidebarEntry('home', { width: 0, height: 0 });
    render(<FeatureWalkthrough />);
    act(() => { useWalkthroughStore.getState().start(); });
    next();
    expect(screen.getByRole('heading')).toHaveTextContent('Home');
    expect(screen.queryByTestId('walkthrough-spotlight')).not.toBeInTheDocument();
    expect(dialog().style.transform).toContain('translate(-50%, -50%)');
  });

  it('leaves out the areas the user cannot open', () => {
    expect(stepsFor(['selling', 'people', 'more']).map((s) => s.id)).toEqual(['welcome', 'selling', 'people', 'reports', 'more', 'help-settings', 'ai']);
  });

  it('starts again from the first step when asked', () => {
    markWalkthroughSeen('u1');
    render(<FeatureWalkthrough />);
    act(() => { useWalkthroughStore.getState().start(); });
    next();
    next();
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    act(() => { useWalkthroughStore.getState().start(); });
    expect(screen.getByRole('heading')).toHaveTextContent('Welcome to SoftdigitIMS');
  });
});

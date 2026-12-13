import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { FeatureWalkthrough } from './FeatureWalkthrough';
import { WALKTHROUGH_STEPS, markWalkthroughSeen, useWalkthroughStore, walkthroughSeen } from '@/lib/walkthrough';

const state: { role: string; id: string; companyId?: string; meConfig: unknown } = { role: 'OWNER', id: 'u1', meConfig: null };
const put = vi.hoisted(() => vi.fn(() => Promise.resolve()));
const fetchMeConfig = vi.hoisted(() => vi.fn<() => Promise<unknown>>());
vi.mock('@/api/client', () => ({ api: { put } }));
vi.mock('@/api/me-config', () => ({ fetchMeConfig }));
vi.mock('@/hooks/use-me-config', () => ({ useMeConfig: () => state.meConfig }));
vi.mock('@/store/authStore', () => ({
  useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: state.id, name: 'Owner', role: state.role, companyId: state.companyId, permissions: [] } }),
}));

/** The least of `/me/config` the tour reads; no sidebar, so the built-in one is used. */
const config = (walkthroughSeenOnAccount: boolean) => ({
  apps: [], modules: {}, sidebar: [], preferences: walkthroughSeenOnAccount ? { ui: { walkthroughSeen: true } } : {},
});
const wait = () => act(async () => { await vi.advanceTimersByTimeAsync(2000); });
/** What the account answers when the tour asks. */
const accountAnswers = (seen: boolean) => fetchMeConfig.mockResolvedValue({ data: config(seen) });

/** An element the tour points at, with the box the browser would give it. */
function target(tag: string, attributes: Record<string, string>, rect: Partial<DOMRect> = {}) {
  const el = document.createElement(tag);
  Object.entries(attributes).forEach(([name, value]) => el.setAttribute(name, value));
  el.getBoundingClientRect = () => ({ top: 100, left: 10, width: 200, height: 40, right: 210, bottom: 140, x: 10, y: 100, toJSON: () => ({}), ...rect }) as DOMRect;
  document.body.appendChild(el);
  return el;
}

const menu = (rect: Partial<DOMRect> = {}) => target('aside', { class: 'simple-sidebar' }, rect);
const allTargets = () => {
  menu();
  target('button', { class: 'erp-launcher-trigger' });
  target('button', { 'data-tour': 'ai-assistant' });
};

const dialog = () => screen.getByRole('dialog');
const next = () => fireEvent.click(screen.getByRole('button', { name: /^(Continue|Done)$/ }));

describe('FeatureWalkthrough', () => {
  beforeEach(() => {
    localStorage.clear();
    state.role = 'OWNER';
    state.id = 'u1';
    state.companyId = undefined;
    state.meConfig = null;
    put.mockClear();
    fetchMeConfig.mockReset();
    useWalkthroughStore.setState({ open: false, index: 0 });
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('opens by itself the first time, with End tour and Continue', () => {
    allTargets();
    render(<FeatureWalkthrough />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(700); });
    expect(dialog()).toHaveTextContent('Welcome to SoftdigitIMS');
    expect(screen.getByRole('button', { name: 'End tour' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeInTheDocument();
    expect(dialog()).toHaveTextContent(`1 of ${WALKTHROUGH_STEPS.length}`);
  });

  it('does not open again once seen', () => {
    markWalkthroughSeen('u1');
    render(<FeatureWalkthrough />);
    act(() => { vi.advanceTimersByTime(2000); });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('does not open again after a reload part way through', async () => {
    const first = render(<FeatureWalkthrough />);
    await wait();
    expect(dialog()).toBeInTheDocument();
    first.unmount();
    useWalkthroughStore.setState({ open: false, index: 0 }); // a reload starts the store again
    render(<FeatureWalkthrough />);
    await wait();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('asks the account before opening: a tour seen elsewhere stays closed, even with an older copy kept here', async () => {
    state.id = 'u2';
    state.companyId = 'c1';
    state.meConfig = config(false); // kept from before the tour was seen on another device
    accountAnswers(true);
    render(<FeatureWalkthrough />);
    await wait();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(walkthroughSeen('u2')).toBe(true);
    expect(put).not.toHaveBeenCalled();
  });

  it('stays closed, and tries again next time, when the account cannot be read', async () => {
    state.id = 'u5';
    state.companyId = 'c1';
    fetchMeConfig.mockRejectedValue(new Error('offline'));
    render(<FeatureWalkthrough />);
    await wait();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(walkthroughSeen('u5')).toBe(false);
  });

  it('saves to the account as soon as it opens by itself', async () => {
    state.id = 'u3';
    state.companyId = 'c1';
    accountAnswers(false);
    render(<FeatureWalkthrough />);
    await wait();
    expect(dialog()).toHaveTextContent('Welcome to SoftdigitIMS');
    expect(put).toHaveBeenCalledWith('/me/preferences/ui', { walkthroughSeen: true });
    fireEvent.click(screen.getByRole('button', { name: 'Close tour' }));
    expect(put).toHaveBeenCalledTimes(1);
  });

  it('tells the account about a tour already seen on this browser, without opening it', async () => {
    state.id = 'u4';
    state.companyId = 'c1';
    state.meConfig = config(false);
    markWalkthroughSeen('u4');
    render(<FeatureWalkthrough />);
    await wait();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(put).toHaveBeenCalledWith('/me/preferences/ui', { walkthroughSeen: true });
  });

  it('is three steps, ends with Done and remembers it', () => {
    allTargets();
    render(<FeatureWalkthrough />);
    act(() => { useWalkthroughStore.getState().start(); });
    const titles: string[] = [];
    for (let i = 0; i < WALKTHROUGH_STEPS.length; i += 1) {
      titles.push(screen.getByRole('heading').textContent ?? '');
      if (i === WALKTHROUGH_STEPS.length - 1) expect(screen.getByRole('button', { name: 'Done' })).toBeInTheDocument();
      next();
    }
    expect(titles).toEqual(['Welcome to SoftdigitIMS', 'Accounting and reports', 'Ask AI']);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(walkthroughSeen('u1')).toBe(true);
  });

  it('leaves out a step whose button is not on the page', () => {
    menu();
    render(<FeatureWalkthrough />);
    act(() => { useWalkthroughStore.getState().start(); });
    expect(screen.getByRole('button', { name: 'Done' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'End tour' })).not.toBeInTheDocument();
  });

  it.each([
    ['End tour', () => fireEvent.click(screen.getByRole('button', { name: 'End tour' }))],
    ['the close button', () => fireEvent.click(screen.getByRole('button', { name: 'Close tour' }))],
    ['Escape', () => fireEvent.keyDown(document, { key: 'Escape' })],
    ['a click outside', () => fireEvent.click(screen.getByTestId('feature-walkthrough'))],
  ])('closes on %s and remembers it', (_how, close) => {
    allTargets();
    render(<FeatureWalkthrough />);
    act(() => { useWalkthroughStore.getState().start(); });
    close();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(walkthroughSeen('u1')).toBe(true);
  });

  it('highlights the menu and points the card at it from the side', () => {
    menu({ top: 0, left: 0, width: 240, height: 700, right: 240, bottom: 700 });
    render(<FeatureWalkthrough />);
    act(() => { useWalkthroughStore.getState().start(); });
    const spot = screen.getByTestId('walkthrough-spotlight');
    expect(spot.style.top).toBe('0px');
    expect(spot.style.width).toBe('246px');
    expect(dialog().style.left).toBe(`${240 + 14}px`);
    expect(screen.getByTestId('walkthrough-arrow')).toHaveAttribute('data-side', 'left');
  });

  it('shows a centred card when the menu is not on screen (mobile drawer closed)', () => {
    menu({ width: 0, height: 0 });
    render(<FeatureWalkthrough />);
    act(() => { useWalkthroughStore.getState().start(); });
    expect(screen.getByRole('heading')).toHaveTextContent('Welcome to SoftdigitIMS');
    expect(screen.queryByTestId('walkthrough-spotlight')).not.toBeInTheDocument();
    expect(screen.queryByTestId('walkthrough-arrow')).not.toBeInTheDocument();
  });
});

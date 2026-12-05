import { beforeEach, describe, expect, it, vi } from 'vitest';
import { activeSupportSessionId, endSupportSession, setActiveSupportSession } from './support-session';

describe('endSupportSession', () => {
  beforeEach(() => window.sessionStorage.clear());

  it('ends the session on the server, then forgets it here', async () => {
    setActiveSupportSession({ id: 's-1' });
    const post = vi.fn().mockResolvedValue({});
    await expect(endSupportSession(post)).resolves.toBe(true);
    expect(post).toHaveBeenCalledWith('/support-sessions/s-1/end');
    expect(activeSupportSessionId()).toBeNull();
  });

  it('forgets it here even when the server says it already ended', async () => {
    setActiveSupportSession({ id: 's-2' });
    const post = vi.fn().mockRejectedValue(new Error('403'));
    await expect(endSupportSession(post)).resolves.toBe(false);
    expect(activeSupportSessionId()).toBeNull();
  });

  it('calls nothing when no session is active', async () => {
    const post = vi.fn();
    await expect(endSupportSession(post)).resolves.toBe(false);
    expect(post).not.toHaveBeenCalled();
  });
});

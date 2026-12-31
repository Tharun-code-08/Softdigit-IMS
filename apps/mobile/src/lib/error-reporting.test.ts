import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getRecentErrors,
  installGlobalErrorHandlers,
  reportError,
  resetErrorReportingForTests,
  setErrorReporter,
} from './error-reporting';

beforeEach(() => {
  resetErrorReportingForTests();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('reportError', () => {
  it('forwards a structured report to the configured reporter', () => {
    const reporter = vi.fn();
    setErrorReporter(reporter);

    reportError(new Error('boom'), { source: 'boundary', context: { screen: 'approvals' } });

    expect(reporter).toHaveBeenCalledTimes(1);
    expect(reporter.mock.calls[0][0]).toMatchObject({
      message: 'boom',
      source: 'boundary',
      fatal: false,
      context: { screen: 'approvals' },
    });
    expect(reporter.mock.calls[0][0].stack).toContain('boom');
  });

  it('hands the reporter the thrown value too', () => {
    const reporter = vi.fn();
    setErrorReporter(reporter);
    const error = new TypeError('boom');

    reportError(error);

    expect(reporter.mock.calls[0][1]).toBe(error);
  });

  it('accepts values that are not Error objects', () => {
    reportError('plain text');
    expect(getRecentErrors()[0]).toMatchObject({ message: 'plain text', source: 'manual' });
  });

  it('keeps only the 20 most recent reports, newest first', () => {
    for (let i = 0; i < 25; i++) reportError(new Error(`e${i}`));
    expect(getRecentErrors()).toHaveLength(20);
    expect(getRecentErrors()[0].message).toBe('e24');
  });

  it('never throws, even when the reporter does', () => {
    setErrorReporter(() => {
      throw new Error('reporter down');
    });
    expect(() => reportError(new Error('boom'))).not.toThrow();
  });
});

describe('installGlobalErrorHandlers', () => {
  it('reports uncaught errors and still calls the previous handler', () => {
    const previous = vi.fn();
    let installedHandler: ((error: unknown, isFatal?: boolean) => void) | undefined;
    const errorUtils = {
      getGlobalHandler: () => previous,
      setGlobalHandler: (handler: (error: unknown, isFatal?: boolean) => void) => {
        installedHandler = handler;
      },
    };

    installGlobalErrorHandlers(errorUtils);
    const error = new Error('uncaught');
    installedHandler?.(error, true);

    expect(getRecentErrors()[0]).toMatchObject({ message: 'uncaught', source: 'global', fatal: true });
    expect(previous).toHaveBeenCalledWith(error, true);
  });

  it('installs only once', () => {
    const setGlobalHandler = vi.fn();
    const errorUtils = { getGlobalHandler: () => undefined, setGlobalHandler };
    installGlobalErrorHandlers(errorUtils);
    installGlobalErrorHandlers(errorUtils);
    expect(setGlobalHandler).toHaveBeenCalledTimes(1);
  });

  it('does nothing when the runtime has no ErrorUtils', () => {
    expect(() => installGlobalErrorHandlers(undefined)).not.toThrow();
  });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
import { safeReportError } from './report-error';

describe('safeReportError', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('uses the global reportError', () => {
    const report = vi.fn();
    vi.stubGlobal('reportError', report);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const error = new Error('x');
    safeReportError(error);
    expect(report).toHaveBeenCalledExactlyOnceWith(error);
    expect(log).not.toHaveBeenCalled();
  });

  it('logs to the console where there is no reportError', () => {
    vi.stubGlobal('reportError', undefined);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const error = new Error('x');
    safeReportError(error);
    expect(log).toHaveBeenCalledExactlyOnceWith(error);
  });
});

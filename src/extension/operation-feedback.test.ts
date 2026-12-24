import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  statusBar: {
    name: '',
    text: '',
    tooltip: '',
    show: vi.fn(),
    hide: vi.fn(),
    dispose: vi.fn(),
  },
  showErrorMessage: vi.fn(),
  showInformationMessage: vi.fn(),
  withProgress: vi.fn(),
}));

vi.mock('vscode', () => ({
  StatusBarAlignment: { Left: 1, Right: 2 },
  ProgressLocation: { SourceControl: 1, Window: 10, Notification: 15 },
  window: {
    createStatusBarItem: vi.fn(() => mocks.statusBar),
    showErrorMessage: mocks.showErrorMessage,
    showInformationMessage: mocks.showInformationMessage,
    withProgress: mocks.withProgress,
  },
}));

import { OPERATION_FEEDBACK_DELAY_MS, OperationFeedback } from './operation-feedback';

describe('OperationFeedback', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.showErrorMessage.mockResolvedValue(undefined);
    mocks.showInformationMessage.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns task result and does not show status bar for fast operations', async () => {
    const feedback = new OperationFeedback();
    const result = await feedback.run({ title: 'Fast' }, async () => 42);
    expect(result).toBe(42);
    expect(mocks.statusBar.show).not.toHaveBeenCalled();
    feedback.dispose();
  });

  it('shows delayed status bar and hides it after completion', async () => {
    vi.useFakeTimers();
    const feedback = new OperationFeedback();
    let finish: (() => void) | undefined;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const run = feedback.run({ title: 'Slow operation' }, () => pending);
    await vi.advanceTimersByTimeAsync(OPERATION_FEEDBACK_DELAY_MS);
    expect(mocks.statusBar.show).toHaveBeenCalled();
    expect(mocks.statusBar.text).toContain('Slow operation');
    finish?.();
    await run;
    expect(mocks.statusBar.hide).toHaveBeenCalled();
    feedback.dispose();
  });

  it('reports errors with Show Log and opens log action', async () => {
    mocks.showErrorMessage.mockResolvedValueOnce('Show Log');
    const openLog = vi.fn();
    const feedback = new OperationFeedback(openLog);
    const result = await feedback.run({ title: 'Failing' }, async () => {
      throw new Error('boom');
    });
    expect(result).toBeUndefined();
    expect(mocks.showErrorMessage).toHaveBeenCalledWith('JVL: Error: boom', 'Show Log');
    expect(openLog).toHaveBeenCalledTimes(1);
    feedback.dispose();
  });

  it('shows success notification when configured', async () => {
    const feedback = new OperationFeedback();
    await feedback.run({ title: 'Uploading', progress: 'none', notifySuccess: 'Upload successful' }, async () => {});
    expect(mocks.showInformationMessage).toHaveBeenCalledWith('Upload successful');
    feedback.dispose();
  });
});

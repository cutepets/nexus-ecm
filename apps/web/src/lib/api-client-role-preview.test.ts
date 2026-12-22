import type { AxiosError } from 'axios';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sonner = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock('sonner', () => ({ toast: sonner }));

import { notifyRolePreviewWriteBlocked } from './api-client';

const message = 'Đang xem quyền nên không thể thay đổi dữ liệu.';
const failure = (errorCode: string) =>
  ({ response: { status: 403, data: { message, errorCode } } }) as unknown as AxiosError;

const showToasts = (...texts: string[]) =>
  vi.stubGlobal('document', {
    querySelectorAll: () => texts.map((textContent) => ({ textContent })),
  });

describe('notifyRolePreviewWriteBlocked', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    showToasts();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('announces a write blocked by role preview', () => {
    notifyRolePreviewWriteBlocked(failure('ROLE_PREVIEW_WRITE_FORBIDDEN'));
    vi.runAllTimers();
    expect(sonner.error).toHaveBeenCalledWith(message, { id: 'role-preview-write-blocked' });
  });

  it('does not repeat a message the screen already shows', () => {
    showToasts(message);
    notifyRolePreviewWriteBlocked(failure('ROLE_PREVIEW_WRITE_FORBIDDEN'));
    vi.runAllTimers();
    expect(sonner.error).not.toHaveBeenCalled();
  });

  it('stays silent for other errors', () => {
    notifyRolePreviewWriteBlocked(failure('FORBIDDEN'));
    vi.runAllTimers();
    expect(sonner.error).not.toHaveBeenCalled();
  });
});

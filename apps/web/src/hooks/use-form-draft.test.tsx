import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useState } from 'react';
import { useFormDraft } from './use-form-draft';

vi.mock('@/store/authStore', () => ({
  useAuthStore: (pick: (s: unknown) => unknown) => pick({ user: { id: 'u1', companyId: 'c1' } }),
}));

const KEY = 'softdigit:draft:c1:u1:test-form';

function useTestForm(formKey: string | null = 'test-form') {
  const [value, setValue] = useState({ name: '', qty: 1 });
  const draft = useFormDraft(formKey, value, setValue);
  return { value, setValue, draft };
}

describe('useFormDraft', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it('saves nothing until the person edits the form', () => {
    const { result } = renderHook(() => useTestForm());
    act(() => result.current.setValue({ name: 'Default filled in', qty: 1 }));
    act(() => { vi.advanceTimersByTime(600); });
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('saves the entries after an edit and brings them back next time', () => {
    const first = renderHook(() => useTestForm());
    act(() => first.result.current.draft.bind.onKeyDownCapture());
    act(() => first.result.current.setValue({ name: 'Bolts', qty: 5 }));
    act(() => { vi.advanceTimersByTime(600); });
    expect(JSON.parse(localStorage.getItem(KEY)!).value).toEqual({ name: 'Bolts', qty: 5 });
    expect(first.result.current.draft.savedAt).not.toBeNull();
    first.unmount();

    const second = renderHook(() => useTestForm());
    expect(second.result.current.value).toEqual({ name: 'Bolts', qty: 5 });
    expect(second.result.current.draft.restored).toBe(true);
  });

  it('forgets the draft once cleared, and discard puts the form back', () => {
    const { result } = renderHook(() => useTestForm());
    act(() => result.current.draft.bind.onPointerDownCapture());
    act(() => result.current.setValue({ name: 'Nuts', qty: 2 }));
    act(() => { vi.advanceTimersByTime(600); });
    act(() => result.current.draft.discard());
    expect(result.current.value).toEqual({ name: '', qty: 1 });
    act(() => { vi.advanceTimersByTime(600); });
    expect(localStorage.getItem(KEY)).toBeNull();

    // After a discard, nothing is kept until the person edits again.
    act(() => result.current.setValue({ name: 'Auto default', qty: 1 }));
    act(() => { vi.advanceTimersByTime(600); });
    expect(localStorage.getItem(KEY)).toBeNull();
    act(() => result.current.draft.bind.onKeyDownCapture());
    act(() => result.current.setValue({ name: 'Washers', qty: 3 }));
    act(() => { vi.advanceTimersByTime(600); });
    expect(localStorage.getItem(KEY)).not.toBeNull();
    act(() => result.current.draft.clear());
    act(() => { vi.advanceTimersByTime(600); });
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('keeps no draft when switched off (edit mode)', () => {
    const { result } = renderHook(() => useTestForm(null));
    act(() => result.current.draft.bind.onKeyDownCapture());
    act(() => result.current.setValue({ name: 'Edited', qty: 9 }));
    act(() => { vi.advanceTimersByTime(600); });
    expect(Object.keys(localStorage)).toHaveLength(0);
  });
});

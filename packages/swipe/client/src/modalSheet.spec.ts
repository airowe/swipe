import { describe, expect, it, mock } from 'bun:test';
import { reactNativeStub } from '../../testing/reactNativeStub';
import { renderHook } from '../../testing/renderHook';
import { useBehindSheet, useModalSheet } from './modalSheet';

mock.module('react-native', () => reactNativeStub);

const REACHABLE = { importantForAccessibility: 'auto' } as const;
const HIDDEN = { importantForAccessibility: 'no-hide-descendants' } as const;

describe('modal sheets', () => {
  it('keeps VoiceOver inside an open sheet only', () => {
    let open = false;
    const sheet = renderHook(() => useModalSheet(open));
    expect(sheet.current).toEqual({ accessibilityViewIsModal: false });
    open = true;
    sheet.rerender();
    expect(sheet.current).toEqual({ accessibilityViewIsModal: true });
    sheet.unmount();
  });

  it('hides what is behind from TalkBack until the last sheet closes', () => {
    const behind = renderHook(() => useBehindSheet());
    expect(behind.current).toEqual(REACHABLE);
    const first = renderHook(() => useModalSheet(true));
    const second = renderHook(() => useModalSheet(true));
    behind.rerender();
    expect(behind.current).toEqual(HIDDEN);
    first.unmount();
    behind.rerender();
    expect(behind.current).toEqual(HIDDEN);
    second.unmount();
    behind.rerender();
    expect(behind.current).toEqual(REACHABLE);
    behind.unmount();
  });
});

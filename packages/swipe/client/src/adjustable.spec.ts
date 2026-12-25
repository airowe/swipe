import { describe, expect, it, mock } from 'bun:test';
import type { ReactElement } from 'react';
import { initialAdjustValues, type AdjustModel, type AdjustValues } from '../../shared/adjust';
import { reactNativeStub } from '../../testing/reactNativeStub';
import { findElement, renderHook } from '../../testing/renderHook';

mock.module('react-native', () => reactNativeStub);
const { ColorWheel } = await import('./ColorWheel');
const { ReorderSurface, ResizeHandles } = await import('./FrameOverlays');
const { OpacitySlider } = await import('./OpacitySlider');
const { Slider } = await import('./Slider');
const { SwipePill } = await import('./SwipePill');
const { useAdjustGestures } = await import('./useAdjustGestures');

type Props = Record<string, unknown>;

function controlIn(tree: unknown, testID: string): Props {
  return findElement(tree, (props) => props.testID === testID) ?? {};
}

function perform(control: Props, actionName: string): void {
  (control.onAccessibilityAction as (event: unknown) => void)({ nativeEvent: { actionName } });
}

function actionNames(control: Props): string[] {
  return (control.accessibilityActions as { name: string }[]).map(({ name }) => name);
}

describe('sliders without a finger drag', () => {
  const slider = (value: number, range: { min: number; max: number; step: number }, disabled = false) => {
    const chosen: number[] = [];
    let commits = 0;
    const track = renderHook(() =>
      Slider({
        value,
        ...range,
        disabled,
        onChange: (next) => chosen.push(next),
        onCommit: () => {
          commits += 1;
        },
        testID: 'size',
        accessibilityLabel: 'Size',
      }),
    );
    return { control: controlIn(track.current, 'size'), chosen, commits: () => commits };
  };
  const radius = { min: 0, max: 48, step: 1 };
  const brightness = { min: 0, max: 1, step: 0.01 };

  it.each([
    { value: 12, range: radius, action: 'increment', next: 14 },
    { value: 12, range: radius, action: 'decrement', next: 10 },
    { value: 47, range: radius, action: 'increment', next: 48 },
    { value: 1, range: radius, action: 'decrement', next: 0 },
    { value: 0.5, range: brightness, action: 'increment', next: 0.55 },
    { value: 3, range: { min: 0, max: 8, step: 1 }, action: 'decrement', next: 2 },
  ])('moves $value to $next on $action', ({ value, range, action, next }) => {
    const { control, chosen, commits } = slider(value, range);
    perform(control, action);
    expect(chosen).toEqual([next]);
    expect(commits()).toBe(0);
  });

  it('says it is disabled and stays put', () => {
    const { control, chosen } = slider(12, radius, true);
    perform(control, 'increment');
    expect(control.accessibilityState).toEqual({ disabled: true });
    expect(chosen).toEqual([]);
  });

  // React Native reads min, max and now as whole numbers.
  it.each([
    { value: 12, range: radius, spoken: { min: 0, max: 48, now: 12 } },
    { value: 0.5, range: brightness, spoken: { min: 0, max: 100, now: 50 } },
  ])('reports $value as whole numbers', ({ value, range, spoken }) => {
    expect(slider(value, range).control.accessibilityValue).toEqual(spoken);
  });

  it('moves the image overlay opacity', () => {
    const chosen: number[] = [];
    const track = renderHook(() => OpacitySlider({ value: 0.5, onChange: (next) => chosen.push(next) }));
    const control = controlIn(track.current, 'overlay-slider');
    perform(control, 'increment');
    perform(control, 'decrement');
    expect(chosen).toEqual([0.55, 0.45]);
  });
});

describe('colour wheel without a finger drag', () => {
  const wheel = (value: string, disabled = false) => {
    const chosen: string[] = [];
    const block = renderHook(() =>
      ColorWheel({ value, onChange: (hex) => chosen.push(hex), label: 'Text', disabled, onCommit: () => chosen.push('commit') }),
    );
    return { control: controlIn(block.current, 'color-wheel'), chosen };
  };

  it.each([
    { value: '#FF0000', action: 'increment', next: '#FF8000' },
    { value: '#FF0000', action: 'decrement', next: '#FF0080' },
    { value: '#FF0000', action: 'less-saturated', next: '#FF4040' },
    { value: '#FF8080', action: 'more-saturated', next: '#FF4040' },
    { value: '#FFFFFF', action: 'increment', next: '#FF8000' },
  ])('turns $value into $next on $action', ({ value, action, next }) => {
    const { control, chosen } = wheel(value);
    expect(actionNames(control)).toContain(action);
    perform(control, action);
    expect(chosen).toEqual([next]);
  });

  it('says which colour is chosen', () => {
    expect(wheel('#80FF00').control.accessibilityValue).toEqual({ text: 'Hue 90, saturation 100 percent' });
  });

  it('stays put while disabled', () => {
    const { control, chosen } = wheel('#FF0000', true);
    perform(control, 'increment');
    expect(chosen).toEqual([]);
  });
});

describe('pill handle without a finger drag', () => {
  it.each([
    { dock: 'bottom' as const, action: 'increment', moved: 'top', place: 'Bottom of the screen' },
    { dock: 'top' as const, action: 'decrement', moved: 'bottom', place: 'Top of the screen' },
  ])('moves the menu from the $dock on $action', ({ dock, action, moved, place }) => {
    const docks: string[] = [];
    const pill = renderHook(() =>
      SwipePill({
        dock,
        onMoveDock: (next) => docks.push(next),
        anchorStyle: {},
        pillX: 0 as never,
        pillY: 0 as never,
        contentMaxHeight: 300,
        onHeightChange: () => {},
        backgroundPanHandlers: {},
        handlePanHandlers: {},
        toolbar: null,
        children: null,
      }),
    );
    const handle = controlIn(pill.current, 'pill-handle');
    expect(handle.accessibilityValue).toEqual({ text: place });
    perform(handle, action);
    expect(docks).toEqual([moved]);
  });
});

describe('frame handles without a finger drag', () => {
  const frame = { left: 0, top: 0, width: 200, height: 100 };
  const children = ['Title', 'Price', 'Button'].map((label, index) => ({ index, label }));
  const model = { reorder: { reorderable: true, children } } as unknown as AdjustModel;

  const gestures = (values: AdjustValues = initialAdjustValues()) => {
    const applied: AdjustValues[] = [];
    const hook = renderHook(() =>
      useAdjustGestures({
        frame,
        model,
        values,
        modelRef: { current: model },
        valuesRef: { current: values },
        applyValues: (next) => applied.push(next),
      }),
    );
    return { hook, applied };
  };
  const handle = (dir: string, applied = gestures()) => {
    const tree = ResizeHandles({ frame, pans: applied.hook.current.resizePans });
    return { control: controlIn(tree, `resize-handle-${dir}`), applied: applied.applied };
  };

  it.each([
    { dir: 'se', action: 'increment', size: { width: 208, height: 108 } },
    { dir: 'nw', action: 'increment', size: { width: 208, height: 108 } },
    { dir: 'w', action: 'decrement', size: { width: 192, height: 100 } },
    { dir: 'n', action: 'decrement', size: { width: 200, height: 92 } },
  ])('resizes from $dir on $action', ({ dir, action, size }) => {
    const { control, applied } = handle(dir);
    perform(control, action);
    expect(applied).toEqual([{ ...initialAdjustValues(), ...size }]);
  });

  it('names each handle and the current size', () => {
    const { control } = handle('se');
    expect(control.accessibilityLabel).toBe('Resize from bottom right corner');
    expect(control.accessibilityValue).toEqual({ text: '200 wide, 100 high' });
  });

  it('offers every swap of neighbours in the order on screen', () => {
    const { hook, applied } = gestures({ ...initialAdjustValues(), order: [2, 0, 1] });
    const { reorderPan, reorderLabels, moveChildDown } = hook.current;
    const surface = ReorderSurface({
      frame,
      panHandlers: reorderPan.panHandlers,
      labels: reorderLabels,
      onMoveDown: moveChildDown,
    }) as ReactElement<Props>;
    expect(surface.props.accessible).toBe(true);
    expect(surface.props.accessibilityValue).toEqual({ text: 'Button, Title, Price' });
    expect(surface.props.accessibilityActions).toEqual([
      { name: 'move-down-0', label: 'Move Button down' },
      { name: 'move-down-1', label: 'Move Title down' },
    ]);
    perform(surface.props, 'move-down-1');
    expect(applied.map(({ order }) => order)).toEqual([[2, 1, 0]]);
  });
});

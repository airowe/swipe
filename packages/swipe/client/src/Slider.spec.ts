import { describe, expect, it, mock } from 'bun:test';
import type { ReactElement } from 'react';
import { reactNativeStub } from '../../testing/reactNativeStub';
import { renderHook } from '../../testing/renderHook';

mock.module('react-native', () => reactNativeStub);
const { Slider } = await import('./Slider');
const { OpacitySlider } = await import('./OpacitySlider');
const { ColorWheel } = await import('./ColorWheel');

const sliders = {
  Slider: () =>
    Slider({ value: 50, min: 0, max: 100, step: 1, onChange: () => {}, testID: 'size', accessibilityLabel: 'Size' }),
  OpacitySlider: () => OpacitySlider({ value: 0.5, onChange: () => {} }),
};

describe('slider touches', () => {
  // locationX is measured from the view under the finger, so the knob and the
  // fill must let touches through to the track.
  it.each(['Slider', 'OpacitySlider'] as const)('%s measures every touch from its track', (name) => {
    const track = renderHook<ReactElement<{ children: ReactElement<{ pointerEvents?: string }>[] }>>(sliders[name]);
    const parts = track.current.props.children;
    expect(parts).toHaveLength(2);
    expect(parts.map((part) => part.props.pointerEvents)).toEqual(['none', 'none']);
  });
});

type Drag = (event: { nativeEvent: { locationX: number; locationY: number } }, gesture: { dx: number; dy: number }) => void;
type DragProps = {
  onLayout?: (event: { nativeEvent: { layout: { width: number } } }) => void;
  onPanResponderGrant: Drag;
  onPanResponderMove: Drag;
};

describe('dragging onto another view', () => {
  const TRACK = 200;
  const START = 50;
  const MOVED = 100;
  const touch = (locationX: number, locationY = 0) => ({ nativeEvent: { locationX, locationY } });

  // Android measures locationX from the view that is under the finger now, which
  // is another view once the finger leaves the control or the menu grows.
  const ELSEWHERE = touch(3, 3);

  it.each([
    {
      name: 'Slider',
      render: (onChange: (value: number) => void) =>
        Slider({ value: 0, min: 0, max: 100, step: 1, onChange, testID: 'size', accessibilityLabel: 'Size' }),
      expected: [25, 75],
    },
    {
      name: 'OpacitySlider',
      render: (onChange: (value: number) => void) => OpacitySlider({ value: 0, onChange }),
      expected: [0.25, 0.75],
    },
  ])('$name keeps following the finger', ({ render, expected }) => {
    const values: number[] = [];
    const slider = renderHook<ReactElement<DragProps>>(() => render((value) => values.push(value)));
    const track = slider.current.props;
    track.onLayout?.({ nativeEvent: { layout: { width: TRACK } } });
    track.onPanResponderGrant(touch(START), { dx: 0, dy: 0 });
    track.onPanResponderMove(ELSEWHERE, { dx: MOVED, dy: 0 });
    expect(values).toEqual([...expected]);
  });

  it('ColorWheel keeps following the finger', () => {
    const colorsFor = (move: Parameters<Drag>[0]) => {
      const colors: string[] = [];
      const wheel = renderHook<ReactElement<{ children: ReactElement<DragProps>[] }>>(() =>
        ColorWheel({ value: '#FF0000', onChange: (color) => colors.push(color), label: 'Fill' }),
      );
      const surface = wheel.current.props.children[0]!.props;
      surface.onPanResponderGrant(touch(60, 60), { dx: 0, dy: 0 });
      surface.onPanResponderMove(move, { dx: 30, dy: 20 });
      return colors;
    };
    const onTheWheel = colorsFor(touch(90, 80));
    expect(onTheWheel).toHaveLength(2);
    expect(onTheWheel[1]).not.toBe(onTheWheel[0]);
    expect(colorsFor(ELSEWHERE)).toEqual(onTheWheel);
  });
});

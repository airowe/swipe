import { describe, expect, it, mock } from 'bun:test';
import type { ReactElement } from 'react';
import { reactNativeStub } from '../../testing/reactNativeStub';
import { renderHook } from '../../testing/renderHook';

mock.module('react-native', () => reactNativeStub);
const { Slider } = await import('./Slider');
const { OpacitySlider } = await import('./OpacitySlider');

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

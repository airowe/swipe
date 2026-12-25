import { describe, expect, it, mock } from 'bun:test';
import { initialAdjustValues, type AdjustModel, type AdjustValues } from '../../shared/adjust';
import { reactNativeStub } from '../../testing/reactNativeStub';
import { findElement, renderHook } from '../../testing/renderHook';

mock.module('react-native', () => reactNativeStub);
const { StyleControls } = await import('./StyleControls');

const BRAND = { name: 'theme.colors.brand', value: '#FF0000', expression: 'theme.colors.brand' };
const fill = {
  id: 'background:#FFFFFF',
  role: 'background' as const,
  value: '#FFFFFF',
  display: '#FFFFFF',
  literal: true,
  targets: [{ styleName: 'card', property: 'backgroundColor' }],
};
const model: AdjustModel = {
  colors: [fill],
  spacingSupported: false,
  padding: null,
  gap: null,
  radius: null,
  width: null,
  height: null,
  borderWidth: null,
  shadow: null,
  reorder: { reorderable: false, reason: '' },
  tokenColors: [BRAND],
};

function openControls(chosen: string | undefined) {
  const values: AdjustValues = {
    ...initialAdjustValues(),
    colors: chosen === undefined ? {} : { [fill.id]: chosen },
  };
  const controls = renderHook(() => StyleControls({ model, values, onChange: () => {}, disabled: false }));
  return (matches: Parameters<typeof findElement>[1]) => findElement(controls.current, matches);
}

function backgroundOf(chip: Record<string, unknown> | null): unknown {
  const dot = findElement(chip?.children, (item) => Array.isArray(item.style)) as { style: object[] } | null;
  return (dot?.style[1] as { backgroundColor?: string }).backgroundColor;
}

describe('StyleControls colour chip', () => {
  it.each([
    { chosen: undefined, color: '#FFFFFF', label: 'Background #FFFFFF' },
    { chosen: '#00ff00', color: '#00FF00', label: 'Background #00FF00' },
    { chosen: BRAND.expression, color: BRAND.value, label: 'Background theme.colors.brand' },
  ])('shows the chosen colour $chosen', async ({ chosen, color, label }) => {
    const find = openControls(chosen);
    const chip = find((item) => item.testID === 'color-chip-0');
    expect(backgroundOf(chip)).toBe(color);
    expect(chip?.accessibilityLabel).toBe(label);
    (chip?.onPress as () => void)();
    await Promise.resolve();
    expect(find((item) => 'onCommit' in item)?.value).toBe(color);
  });
});

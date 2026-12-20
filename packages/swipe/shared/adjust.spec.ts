import { describe, expect, it } from 'bun:test';
import {
  buildAdjustChanges,
  dragTargetIndex,
  hasAdjustChanges,
  initialAdjustValues,
  isPermutation,
  isReorderIdentity,
  normalizeHex,
  SHADOW_VALUE,
  reorderList,
  type AdjustModel,
  type AdjustValues,
} from './adjust';

const MODEL: AdjustModel = {
  colors: [
    {
      id: 'background:#FFFFFF',
      role: 'background',
      value: '#FFFFFF',
      display: '#FFFFFF',
      literal: true,
      targets: [{ styleName: 'card', property: 'backgroundColor' }],
    },
    {
      id: 'text:#111827',
      role: 'text',
      value: '#111827',
      display: '#111827',
      literal: true,
      targets: [
        { styleName: 'name', property: 'color' },
        { styleName: 'price', property: 'color' },
      ],
    },
  ],
  spacingSupported: true,
  padding: { styleName: 'card', property: 'padding', value: 16, literal: true },
  gap: { styleName: 'card', property: 'gap', value: 10, literal: true },
  radius: { styleName: 'card', property: 'borderRadius', value: 12, literal: true },
  width: { styleName: 'card', property: 'width', value: null, literal: true },
  height: { styleName: 'card', property: 'height', value: null, literal: true },
  borderWidth: null,
  shadow: null,
  reorder: {
    reorderable: true,
    children: [
      { index: 0, label: 'View · topRow' },
      { index: 1, label: 'Text · blurb' },
      { index: 2, label: 'View · bottomRow' },
    ],
  },
};

function values(overrides: Partial<AdjustValues> = {}): AdjustValues {
  return { ...initialAdjustValues(), ...overrides };
}

describe('normalizeHex', () => {
  it('normalizes #rrggbb and #rgb to uppercase six-digit hex', () => {
    expect(normalizeHex('#ffffff')).toBe('#FFFFFF');
    expect(normalizeHex(' #Fde68A ')).toBe('#FDE68A');
    expect(normalizeHex('#abc')).toBe('#AABBCC');
  });

  it('returns null for values that are not hex colors', () => {
    expect(normalizeHex(null)).toBeNull();
    expect(normalizeHex('white')).toBeNull();
    expect(normalizeHex('rgba(0,0,0,0.5)')).toBeNull();
    expect(normalizeHex('#12345')).toBeNull();
  });
});

describe('buildAdjustChanges', () => {
  it('returns no changes for initial values', () => {
    expect(buildAdjustChanges(MODEL, initialAdjustValues())).toEqual([]);
    expect(hasAdjustChanges([])).toBe(false);
  });

  it('emits a style change for every target of a changed color', () => {
    expect(buildAdjustChanges(MODEL, values({ colors: { 'background:#FFFFFF': '#fde68a' } }))).toEqual([
      { kind: 'style', styleName: 'card', property: 'backgroundColor', value: '#FDE68A' },
    ]);
    expect(buildAdjustChanges(MODEL, values({ colors: { 'text:#111827': '#0F766E' } }))).toEqual([
      { kind: 'style', styleName: 'name', property: 'color', value: '#0F766E' },
      { kind: 'style', styleName: 'price', property: 'color', value: '#0F766E' },
    ]);
  });

  it('ignores a color that matches the model value in any case', () => {
    expect(buildAdjustChanges(MODEL, values({ colors: { 'background:#FFFFFF': '#ffffff' } }))).toEqual([]);
  });

  it('emits numeric style changes only when the value differs from the model', () => {
    expect(buildAdjustChanges(MODEL, values({ padding: 16, gap: 10, radius: 12 }))).toEqual([]);
    expect(
      buildAdjustChanges(MODEL, values({ padding: 24, gap: 0, radius: 0, width: 320, height: 180 })),
    ).toEqual([
      { kind: 'style', styleName: 'card', property: 'padding', value: 24 },
      { kind: 'style', styleName: 'card', property: 'gap', value: 0 },
      { kind: 'style', styleName: 'card', property: 'borderRadius', value: 0 },
      { kind: 'style', styleName: 'card', property: 'width', value: 320 },
      { kind: 'style', styleName: 'card', property: 'height', value: 180 },
    ]);
  });

  it('skips spacing values when the model has no control for them', () => {
    const model: AdjustModel = { ...MODEL, spacingSupported: false, padding: null, gap: null, radius: null, width: null, height: null };
    expect(buildAdjustChanges(model, values({ padding: 24, gap: 4, radius: 8, width: 100 }))).toEqual([]);
  });

  it('emits a reorder change only for a real permutation', () => {
    expect(buildAdjustChanges(MODEL, values({ order: [0, 1, 2] }))).toEqual([]);
    expect(buildAdjustChanges(MODEL, values({ order: [2, 0, 1] }))).toEqual([
      { kind: 'reorder', order: [2, 0, 1] },
    ]);
    expect(buildAdjustChanges(MODEL, values({ order: [0, 0, 1] }))).toEqual([]);
  });

  it('skips reorder when the component does not support it', () => {
    const model: AdjustModel = {
      ...MODEL,
      reorder: { reorderable: false, reason: 'Reordering isn\'t supported here.' },
    };
    expect(buildAdjustChanges(model, values({ order: [1, 0, 2] }))).toEqual([]);
  });

  it('combines color, size and reorder changes in a stable order', () => {
    const changes = buildAdjustChanges(
      MODEL,
      values({ colors: { 'background:#FFFFFF': '#000000' }, radius: 4, order: [1, 2, 0] }),
    );
    expect(changes.map((change) => change.kind)).toEqual(['style', 'style', 'reorder']);
  });
});

describe('border and shadow', () => {
  it('emits border width and shadow changes', () => {
    const model: AdjustModel = {
      ...MODEL,
      borderWidth: { styleName: 'card', property: 'borderWidth', value: 0, literal: true },
      shadow: { styleName: 'card', property: 'boxShadow', value: false, literal: true },
    };
    expect(buildAdjustChanges(model, values({ borderWidth: 2, shadow: true }))).toEqual([
      { kind: 'style', styleName: 'card', property: 'borderWidth', value: 2 },
      { kind: 'style', styleName: 'card', property: 'boxShadow', value: SHADOW_VALUE },
    ]);
  });

  it('turns an existing shadow off and skips unchanged values', () => {
    const model: AdjustModel = {
      ...MODEL,
      shadow: { styleName: 'card', property: 'boxShadow', value: true, literal: true },
    };
    expect(buildAdjustChanges(model, values({ shadow: false }))).toEqual([
      { kind: 'style', styleName: 'card', property: 'boxShadow', value: 'none' },
    ]);
    expect(buildAdjustChanges(model, values({ shadow: true }))).toEqual([]);
  });
});

describe('reorder helpers', () => {
  it('reorders a list by moving one item to a new index', () => {
    expect(reorderList(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(reorderList(['a', 'b', 'c', 'd'], 3, 1)).toEqual(['a', 'd', 'b', 'c']);
    expect(reorderList(['a', 'b'], 0, 9)).toEqual(['a', 'b']);
    expect(reorderList(['a', 'b'], -1, 1)).toEqual(['a', 'b']);
  });

  it('maps a vertical drag distance to a target index clamped to the list', () => {
    expect(dragTargetIndex(0, 0, 40, 3)).toBe(0);
    expect(dragTargetIndex(0, 45, 40, 3)).toBe(1);
    expect(dragTargetIndex(0, 95, 40, 3)).toBe(2);
    expect(dragTargetIndex(0, 400, 40, 3)).toBe(2);
    expect(dragTargetIndex(2, -90, 40, 3)).toBe(0);
    expect(dragTargetIndex(1, -5, 40, 3)).toBe(1);
  });

  it('recognizes the identity order and valid permutations', () => {
    expect(isReorderIdentity([0, 1, 2])).toBe(true);
    expect(isReorderIdentity([1, 0, 2])).toBe(false);
    expect(isPermutation([2, 0, 1], 3)).toBe(true);
    expect(isPermutation([0, 1], 3)).toBe(false);
    expect(isPermutation([0, 0, 1], 3)).toBe(false);
    expect(isPermutation([0, 1, 3], 3)).toBe(false);
  });
});

describe('token-aware adjust changes', () => {
  const tokenModel: AdjustModel = {
    ...MODEL,
    radius: { styleName: 'card', property: 'borderRadius', value: 12, literal: true },
    padding: { styleName: 'card', property: 'padding', value: 16, literal: true },
    tokenColors: [{ name: 'theme.colors.accent', value: '#FF5A1F', expression: 'theme.colors.accent' }],
    tokenSpacing: [{ name: 'Spacing.three', value: 16, expression: 'Spacing.three' }],
    tokenRadius: [{ name: 'theme.radius.card', value: 12, expression: 'theme.radius.card' }],
  };

  it('writes a token expression when a token colour is picked', () => {
    const changes = buildAdjustChanges(
      tokenModel,
      values({ colors: { 'background:#FFFFFF': 'theme.colors.accent' } }),
    );
    expect(changes).toEqual([
      { kind: 'style', styleName: 'card', property: 'backgroundColor', value: 'theme.colors.accent' },
    ]);
  });

  it('writes a literal when the wheel picks a hex colour, even over an existing token', () => {
    const model: AdjustModel = {
      ...tokenModel,
      colors: tokenModel.colors.map((color) =>
        color.role === 'background'
          ? { ...color, value: '#FF5A1F', display: 'theme.colors.accent', literal: false, token: 'theme.colors.accent' }
          : color,
      ),
    };
    const changes = buildAdjustChanges(model, values({ colors: { 'background:#FFFFFF': '#000000' } }));
    expect(changes).toEqual([
      { kind: 'style', styleName: 'card', property: 'backgroundColor', value: '#000000' },
    ]);
  });

  it('skips a token colour that is already applied', () => {
    const model: AdjustModel = {
      ...tokenModel,
      colors: tokenModel.colors.map((color) =>
        color.role === 'background'
          ? { ...color, value: '#FF5A1F', display: 'theme.colors.accent', literal: false, token: 'theme.colors.accent' }
          : color,
      ),
    };
    expect(buildAdjustChanges(model, values({ colors: { 'background:#FFFFFF': 'theme.colors.accent' } }))).toEqual([]);
  });

  it('snaps radius and spacing values within one pixel to token expressions', () => {
    expect(buildAdjustChanges(tokenModel, values({ radius: 13 }))).toEqual([
      { kind: 'style', styleName: 'card', property: 'borderRadius', value: 'theme.radius.card' },
    ]);
    expect(buildAdjustChanges(tokenModel, values({ padding: 15 }))).toEqual([
      { kind: 'style', styleName: 'card', property: 'padding', value: 'Spacing.three' },
    ]);
    expect(buildAdjustChanges(tokenModel, values({ radius: 20 }))).toEqual([
      { kind: 'style', styleName: 'card', property: 'borderRadius', value: 20 },
    ]);
  });

  it('writes a literal when a slider moves away from a token value', () => {
    const model: AdjustModel = {
      ...tokenModel,
      radius: { styleName: 'card', property: 'borderRadius', value: 12, literal: false, token: 'theme.radius.card' },
    };
    expect(buildAdjustChanges(model, values({ radius: 20 }))).toEqual([
      { kind: 'style', styleName: 'card', property: 'borderRadius', value: 20 },
    ]);
    expect(buildAdjustChanges(model, values({ radius: 11 }))).toEqual([]);
  });
});

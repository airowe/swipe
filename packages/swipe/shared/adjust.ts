export const COLOR_ROLES = ['background', 'text', 'accent'] as const;

export type ColorRole = (typeof COLOR_ROLES)[number];

export type StyleTarget = {
  styleName: string;
  property: string;
};

export type ColorControl = {
  id: string;
  role: ColorRole;
  value: string | null;
  display: string;
  literal: boolean;
  targets: StyleTarget[];
};

export type NumberControl = {
  styleName: string;
  property: string;
  value: number | null;
  literal: boolean;
};

export type ReorderChild = {
  index: number;
  label: string;
};

export type ReorderInfo =
  | { reorderable: true; children: ReorderChild[] }
  | { reorderable: false; reason: string };

export type ShadowControl = {
  styleName: string;
  property: 'boxShadow';
  value: boolean;
  literal: boolean;
};

export type AdjustModel = {
  colors: ColorControl[];
  spacingSupported: boolean;
  padding: NumberControl | null;
  gap: NumberControl | null;
  radius: NumberControl | null;
  width: NumberControl | null;
  height: NumberControl | null;
  borderWidth: NumberControl | null;
  shadow: ShadowControl | null;
  reorder: ReorderInfo;
};

export const SHADOW_VALUE = '0px 4px 12px rgba(0, 0, 0, 0.25)';
export const SHADOW_OFF_VALUE = 'none';

export type StyleChange = {
  kind: 'style';
  styleName: string;
  property: string;
  value: string | number;
};

export type ReorderChange = {
  kind: 'reorder';
  order: number[];
};

export type AdjustChange = StyleChange | ReorderChange;

export type AdjustValues = {
  colors: Record<string, string>;
  padding: number | null;
  gap: number | null;
  radius: number | null;
  width: number | null;
  height: number | null;
  borderWidth: number | null;
  shadow: boolean | null;
  order: number[] | null;
};

export const REORDER_MAP_REASON =
  "Reordering isn't supported here — these children are rendered from data (map).";

export function initialAdjustValues(): AdjustValues {
  return {
    colors: {},
    padding: null,
    gap: null,
    radius: null,
    width: null,
    height: null,
    borderWidth: null,
    shadow: null,
    order: null,
  };
}

export function normalizeHex(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  const short = /^#([0-9a-fA-F]{3})$/.exec(trimmed);
  if (short) {
    const [r, g, b] = short[1].split('');
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed.toUpperCase();
  return null;
}

export function isReorderIdentity(order: readonly number[]): boolean {
  return order.every((value, index) => value === index);
}

export function isPermutation(order: readonly number[], count: number): boolean {
  if (order.length !== count) return false;
  const seen = new Set<number>();
  for (const value of order) {
    if (!Number.isInteger(value) || value < 0 || value >= count || seen.has(value)) return false;
    seen.add(value);
  }
  return true;
}

export function reorderList<T>(items: readonly T[], from: number, to: number): T[] {
  if (from < 0 || from >= items.length || to < 0 || to >= items.length || from === to) {
    return [...items];
  }
  const next = [...items];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

export function dragTargetIndex(from: number, dy: number, rowHeight: number, count: number): number {
  if (count <= 0) return 0;
  if (rowHeight <= 0) return Math.min(count - 1, Math.max(0, from));
  const raw = from + Math.round(dy / rowHeight);
  return Math.min(count - 1, Math.max(0, raw));
}

function numberChange(
  control: NumberControl | null,
  value: number | null,
): StyleChange | null {
  if (!control || value === null || control.value === value) return null;
  return { kind: 'style', styleName: control.styleName, property: control.property, value };
}

export function buildAdjustChanges(model: AdjustModel, values: AdjustValues): AdjustChange[] {
  const changes: AdjustChange[] = [];
  for (const color of model.colors) {
    const next = values.colors[color.id];
    if (next === undefined) continue;
    const normalized = normalizeHex(next);
    if (!normalized || normalized === color.value) continue;
    for (const target of color.targets) {
      changes.push({
        kind: 'style',
        styleName: target.styleName,
        property: target.property,
        value: normalized,
      });
    }
  }
  for (const [control, value] of [
    [model.padding, values.padding],
    [model.gap, values.gap],
    [model.radius, values.radius],
    [model.width, values.width],
    [model.height, values.height],
    [model.borderWidth, values.borderWidth],
  ] as const) {
    const change = numberChange(control, value);
    if (change) changes.push(change);
  }
  if (model.shadow && values.shadow !== null && values.shadow !== model.shadow.value) {
    changes.push({
      kind: 'style',
      styleName: model.shadow.styleName,
      property: model.shadow.property,
      value: values.shadow ? SHADOW_VALUE : SHADOW_OFF_VALUE,
    });
  }
  if (
    values.order &&
    model.reorder.reorderable &&
    model.reorder.children.length === values.order.length &&
    isPermutation(values.order, model.reorder.children.length) &&
    !isReorderIdentity(values.order)
  ) {
    changes.push({ kind: 'reorder', order: [...values.order] });
  }
  return changes;
}

export function hasAdjustChanges(changes: readonly AdjustChange[]): boolean {
  return changes.length > 0;
}

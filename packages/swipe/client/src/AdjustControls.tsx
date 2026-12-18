import { useMemo, useRef, useState } from 'react';
import { PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';
import {
  dragTargetIndex,
  normalizeHex,
  reorderList,
  type AdjustModel,
  type AdjustValues,
  type ColorControl,
} from '../../shared/adjust';
import { ColorWheel } from './ColorWheel';
import { Slider } from './Slider';

export const ADJUST_TABS = ['Color', 'Size', 'Reorder'] as const;
export type AdjustTab = (typeof ADJUST_TABS)[number];

type AdjustControlsProps = {
  model: AdjustModel;
  values: AdjustValues;
  onChange: (next: AdjustValues) => void;
  tab: AdjustTab;
  onTabChange: (tab: AdjustTab) => void;
  disabled: boolean;
  frameSize: { width: number; height: number };
  onReorderDragChange?: (dragging: boolean) => void;
};

const ROLE_LABELS: Record<ColorControl['role'], string> = {
  background: 'Background',
  text: 'Text',
  accent: 'Accent',
};

const PADDING_RANGE = { min: 0, max: 48 };
const GAP_RANGE = { min: 0, max: 32 };
const RADIUS_RANGE = { min: 0, max: 48 };
const REORDER_ROW_HEIGHT = 40;
const LONG_PRESS_MS = 250;

function colorDisplay(color: ColorControl, chosen: string | undefined): string {
  return normalizeHex(chosen) ?? color.display;
}

function NumberRow({
  label,
  value,
  min,
  max,
  onChange,
  testID,
  disabled,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
  testID: string;
  disabled: boolean;
}) {
  return (
    <View style={styles.numberRow}>
      <Text style={styles.numberLabel}>{label}</Text>
      <Slider
        value={value}
        min={min}
        max={max}
        step={1}
        onChange={onChange}
        testID={`slider-${testID}`}
        accessibilityLabel={`${label} slider`}
        disabled={disabled}
      />
      <Text testID={`adjust-value-${testID}`} style={styles.numberValue}>
        {value}
      </Text>
    </View>
  );
}

type ReorderRowProps = {
  originalIndex: number;
  label: string;
  position: number;
  count: number;
  disabled: boolean;
  dragging: boolean;
  dragOffsetY: number;
  dropTarget: boolean;
  onDragStart: (from: number, originalIndex: number) => void;
  onDragMove: (dy: number) => void;
  onDragEnd: () => void;
  onDragCancel: () => void;
};

function ReorderRow({
  originalIndex,
  label,
  position,
  count,
  disabled,
  dragging,
  dragOffsetY,
  dropTarget,
  onDragStart,
  onDragMove,
  onDragEnd,
  onDragCancel,
}: ReorderRowProps) {
  const stateRef = useRef({ position, count, disabled });
  stateRef.current = { position, count, disabled };
  const handlersRef = useRef({ onDragStart, onDragMove, onDragEnd, onDragCancel });
  handlersRef.current = { onDragStart, onDragMove, onDragEnd, onDragCancel };
  const activeRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const panResponder = useMemo(() => {
    const clearTimer = () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
    return PanResponder.create({
      onStartShouldSetPanResponder: () => !stateRef.current.disabled,
      onMoveShouldSetPanResponder: () => !stateRef.current.disabled,
      onPanResponderGrant: () => {
        activeRef.current = false;
        clearTimer();
        timerRef.current = setTimeout(() => {
          timerRef.current = null;
          activeRef.current = true;
          handlersRef.current.onDragStart(stateRef.current.position, originalIndex);
        }, LONG_PRESS_MS);
      },
      onPanResponderMove: (_, gesture) => {
        if (!activeRef.current) {
          if (Math.abs(gesture.dy) > 8 || Math.abs(gesture.dx) > 8) clearTimer();
          return;
        }
        handlersRef.current.onDragMove(gesture.dy);
      },
      onPanResponderRelease: () => {
        clearTimer();
        if (activeRef.current) {
          activeRef.current = false;
          handlersRef.current.onDragEnd();
        }
      },
      onPanResponderTerminate: () => {
        clearTimer();
        if (activeRef.current) {
          activeRef.current = false;
          handlersRef.current.onDragCancel();
        }
      },
    });
  }, [originalIndex]);
  return (
    <View
      testID={`reorder-row-${originalIndex}`}
      accessibilityRole="adjustable"
      accessibilityLabel={`Move ${label}`}
      style={[
        styles.reorderRow,
        dropTarget && styles.reorderRowTarget,
        dragging && styles.reorderRowActive,
        dragging && { transform: [{ translateY: dragOffsetY }] },
      ]}
      {...panResponder.panHandlers}
    >
      <View style={styles.reorderGrip}>
        <View style={styles.gripBar} />
        <View style={styles.gripBar} />
        <View style={styles.gripBar} />
      </View>
      <Text style={styles.reorderPosition}>{position + 1}</Text>
      <Text style={styles.reorderLabel} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

export function AdjustControls({
  model,
  values,
  onChange,
  tab,
  onTabChange,
  disabled,
  frameSize,
  onReorderDragChange,
}: AdjustControlsProps) {
  const [selectedColorId, setSelectedColorId] = useState<string | null>(model.colors[0]?.id ?? null);
  const selectedColor =
    model.colors.find((color) => color.id === selectedColorId) ?? model.colors[0] ?? null;
  const [drag, setDrag] = useState<{
    from: number;
    originalIndex: number;
    target: number;
    dy: number;
  } | null>(null);

  const identityOrder = model.reorder.reorderable
    ? model.reorder.children.map((child) => child.index)
    : [];
  const order = values.order ?? identityOrder;
  const dragRef = useRef(drag);
  dragRef.current = drag;
  const onReorderDragChangeRef = useRef(onReorderDragChange);
  onReorderDragChangeRef.current = onReorderDragChange;

  const setColor = (id: string, hex: string) => {
    onChange({ ...values, colors: { ...values.colors, [id]: hex } });
  };
  const setNumber = (key: 'padding' | 'gap' | 'radius', value: number) => {
    onChange({ ...values, [key]: value });
  };

  return (
    <View style={styles.wrap}>
      <View style={styles.tabs} testID="adjust-tabs">
        {ADJUST_TABS.map((item) => {
          const selected = tab === item;
          return (
            <Pressable
              key={item}
              testID={`adjust-tab-${item.toLowerCase()}`}
              accessibilityRole="button"
              accessibilityLabel={`${item} adjustments`}
              accessibilityState={{ selected }}
              style={[styles.tab, selected && styles.tabActive]}
              onPress={() => onTabChange(item)}
            >
              <Text style={[styles.tabText, selected && styles.tabTextActive]}>{item}</Text>
            </Pressable>
          );
        })}
      </View>

      {tab === 'Color' ? (
        model.colors.length === 0 ? (
          <Text testID="adjust-color-empty" style={styles.hint}>
            No background, text or accent colors were found in this component's styles.
          </Text>
        ) : (
          <View style={styles.colorSection}>
          <View style={styles.colorRow}>
            <View style={styles.chips}>
              {model.colors.map((color, index) => {
                const selected = selectedColor?.id === color.id;
                const chosen = values.colors[color.id];
                const swatch = normalizeHex(chosen) ?? color.value ?? '#000000';
                return (
                  <Pressable
                    key={color.id}
                    testID={`color-chip-${index}`}
                    accessibilityRole="button"
                    accessibilityLabel={`${ROLE_LABELS[color.role]} ${colorDisplay(color, chosen)}`}
                    accessibilityState={{ selected }}
                    style={[styles.chip, selected && styles.chipActive]}
                    onPress={() => setSelectedColorId(color.id)}
                  >
                    <View style={[styles.swatch, { backgroundColor: swatch }]} />
                    <Text style={styles.chipText} numberOfLines={1}>
                      {ROLE_LABELS[color.role]} · {colorDisplay(color, chosen)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            {selectedColor ? (
              <ColorWheel
                value={values.colors[selectedColor.id] ?? selectedColor.value ?? '#000000'}
                onChange={(hex) => setColor(selectedColor.id, hex)}
                label={ROLE_LABELS[selectedColor.role]}
                disabled={disabled}
              />
            ) : null}
          </View>
          {selectedColor && !selectedColor.literal ? (
            <Text testID="color-token-note" style={styles.hint}>
              This value is not a literal in this file, so it cannot be previewed. Keep will ask
              Nexus for the exact value.
            </Text>
          ) : null}
          </View>
        )
      ) : null}

      {tab === 'Size' ? (
        !model.spacingSupported ? (
          <Text testID="adjust-size-unsupported" style={styles.hint}>
            Size and spacing aren't supported here — the root element doesn't use a StyleSheet style.
          </Text>
        ) : (
          <View style={styles.section}>
            <NumberRow
              label="Padding"
              value={values.padding ?? model.padding?.value ?? 0}
              min={PADDING_RANGE.min}
              max={PADDING_RANGE.max}
              onChange={(value) => setNumber('padding', value)}
              testID="padding"
              disabled={disabled}
            />
            <NumberRow
              label="Gap"
              value={values.gap ?? model.gap?.value ?? 0}
              min={GAP_RANGE.min}
              max={GAP_RANGE.max}
              onChange={(value) => setNumber('gap', value)}
              testID="gap"
              disabled={disabled}
            />
            <NumberRow
              label="Corner radius"
              value={values.radius ?? model.radius?.value ?? 0}
              min={RADIUS_RANGE.min}
              max={RADIUS_RANGE.max}
              onChange={(value) => setNumber('radius', value)}
              testID="radius"
              disabled={disabled}
            />
            <View style={styles.sizeReadout}>
              <Text style={styles.sizeReadoutLabel}>Width</Text>
              <Text testID="adjust-width" style={styles.numberValue}>
                {values.width ?? model.width?.value ?? Math.round(frameSize.width)}
              </Text>
              <Text style={styles.sizeReadoutLabel}>Height</Text>
              <Text testID="adjust-height" style={styles.numberValue}>
                {values.height ?? model.height?.value ?? Math.round(frameSize.height)}
              </Text>
            </View>
            <Text style={styles.hint}>
              Drag the handles on the selection outline to change width and height.
            </Text>
            {[model.padding, model.gap, model.radius, model.width, model.height].some(
              (control) => control && !control.literal,
            ) ? (
              <Text testID="size-token-note" style={styles.hint}>
                Some values are not literals in this file, so they cannot be previewed. Keep will ask
                Nexus for those values.
              </Text>
            ) : null}
          </View>
        )
      ) : null}

      {tab === 'Reorder' ? (
        !model.reorder.reorderable ? (
          <Text testID="adjust-reorder-unsupported" style={styles.hint}>
            {model.reorder.reason}
          </Text>
        ) : (
          <View style={styles.section}>
            <Text style={styles.hint}>Long-press a row, then drag to reorder.</Text>
            <View testID="reorder-list">
              {order.map((originalIndex) => {
                const child = model.reorder.reorderable
                  ? model.reorder.children[originalIndex]
                  : null;
                if (!child) return null;
                const position = order.indexOf(originalIndex);
                const dragging = drag?.originalIndex === originalIndex;
                const dropTarget = drag !== null && drag.target === position && !dragging;
                return (
                  <ReorderRow
                    key={originalIndex}
                    originalIndex={originalIndex}
                    label={child.label}
                    position={position}
                    count={order.length}
                    disabled={disabled}
                    dragging={dragging}
                    dragOffsetY={dragging ? drag.dy : 0}
                    dropTarget={dropTarget}
                    onDragStart={(from, original) => {
                      onReorderDragChangeRef.current?.(true);
                      setDrag({ from, originalIndex: original, target: from, dy: 0 });
                    }}
                    onDragMove={(dy) =>
                      setDrag((current) =>
                        current
                          ? {
                              ...current,
                              dy,
                              target: dragTargetIndex(current.from, dy, REORDER_ROW_HEIGHT, order.length),
                            }
                          : current,
                      )
                    }
                    onDragEnd={() => {
                      onReorderDragChangeRef.current?.(false);
                      const current = dragRef.current;
                      setDrag(null);
                      if (!current) return;
                      const next = reorderList(order, current.from, current.target);
                      onChange({ ...values, order: next });
                    }}
                    onDragCancel={() => {
                      onReorderDragChangeRef.current?.(false);
                      setDrag(null);
                    }}
                  />
                );
              })}
            </View>
          </View>
        )
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: 8,
  },
  tabs: {
    flexDirection: 'row',
    padding: 3,
    borderRadius: 10,
    backgroundColor: '#1F2937',
    gap: 3,
  },
  tab: {
    flex: 1,
    minHeight: 32,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
  },
  tabActive: {
    backgroundColor: '#374151',
  },
  tabText: {
    color: '#9CA3AF',
    fontSize: 12,
    fontWeight: '700',
  },
  tabTextActive: {
    color: '#FFFFFF',
  },
  section: {
    gap: 8,
  },
  hint: {
    color: '#9CA3AF',
    fontSize: 12,
  },
  colorSection: {
    gap: 8,
  },
  colorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  chips: {
    flex: 1,
    gap: 6,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 30,
    paddingHorizontal: 8,
    borderRadius: 8,
    backgroundColor: '#1F2937',
  },
  chipActive: {
    backgroundColor: '#374151',
    borderWidth: 1,
    borderColor: '#FF5A1F',
  },
  swatch: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: '#6B7280',
  },
  chipText: {
    flexShrink: 1,
    color: '#E5E7EB',
    fontSize: 11,
    fontWeight: '700',
  },
  numberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  numberLabel: {
    width: 92,
    color: '#D1D5DB',
    fontSize: 12,
    fontWeight: '700',
  },
  numberValue: {
    width: 40,
    color: '#E5E7EB',
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'right',
  },
  sizeReadout: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sizeReadoutLabel: {
    color: '#9CA3AF',
    fontSize: 12,
    fontWeight: '600',
  },
  reorderRow: {
    height: REORDER_ROW_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: '#1F2937',
  },
  reorderRowActive: {
    zIndex: 2,
    backgroundColor: '#374151',
    borderWidth: 1,
    borderColor: '#FF5A1F',
  },
  reorderRowTarget: {
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  reorderGrip: {
    gap: 2,
  },
  gripBar: {
    width: 12,
    height: 2,
    borderRadius: 1,
    backgroundColor: '#6B7280',
  },
  reorderPosition: {
    width: 16,
    color: '#A7F3D0',
    fontSize: 12,
    fontWeight: '800',
  },
  reorderLabel: {
    flex: 1,
    color: '#E5E7EB',
    fontSize: 12,
    fontWeight: '600',
  },
});

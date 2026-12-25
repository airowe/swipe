import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  normalizeHex,
  snapNumberToken,
  type AdjustModel,
  type AdjustValues,
  type ColorControl,
  type ColorRole,
} from '../../shared/adjust';
import { ColorWheel } from './ColorWheel';
import { Icon, type IconName } from './Icon';
import { Slider } from './Slider';
import { scaledSize } from './textScale';
import { useFontScale } from './useFontScale';

export const STYLE_PROPS = ['fill', 'text', 'border', 'radius', 'shadow'] as const;
export type StyleProp = (typeof STYLE_PROPS)[number];

const PROP_META: Record<StyleProp, { icon: IconName; label: string }> = {
  fill: { icon: 'fill', label: 'Fill colour' },
  text: { icon: 'text', label: 'Text colour' },
  border: { icon: 'border', label: 'Border' },
  radius: { icon: 'radius', label: 'Corner radius' },
  shadow: { icon: 'shadow', label: 'Shadow' },
};

const ROLE_LABELS: Record<ColorRole, string> = {
  background: 'Background',
  text: 'Text',
  accent: 'Accent',
};

const BORDER_WIDTH_RANGE = { min: 0, max: 8 };
const RADIUS_RANGE = { min: 0, max: 48 };
const VALUE_WIDTH = 32;
const TOKEN_NAME_WIDTH = 96;

type StyleControlsProps = {
  model: AdjustModel;
  values: AdjustValues;
  onChange: (next: AdjustValues) => void;
  disabled: boolean;
};

function shownColor(
  model: AdjustModel,
  color: ColorControl,
  chosen: string | undefined,
): Pick<ColorControl, 'value' | 'display'> {
  const token = model.tokenColors?.find((option) => option.expression === chosen);
  if (token) return { value: token.value, display: token.expression };
  const hex = normalizeHex(chosen);
  return hex ? { value: hex, display: hex } : color;
}

function colorsFor(model: AdjustModel, prop: StyleProp): ColorControl[] {
  const role: ColorRole | null =
    prop === 'fill' ? 'background' : prop === 'text' ? 'text' : prop === 'border' ? 'accent' : null;
  if (!role) return [];
  return model.colors.filter((color) => color.role === role);
}

export function StyleControls({ model, values, onChange, disabled }: StyleControlsProps) {
  const fontScale = useFontScale();
  const [prop, setProp] = useState<StyleProp>('fill');
  const [wheelId, setWheelId] = useState<string | null>(null);

  const colors = colorsFor(model, prop);
  const selected = colors.find((color) => color.id === wheelId) ?? null;

  const setColor = (id: string, hex: string) => {
    onChange({ ...values, colors: { ...values.colors, [id]: hex } });
  };

  const pickProp = (next: StyleProp) => {
    setProp(next);
    setWheelId(null);
  };

  const applyTokenColor = (expression: string) => {
    const next = { ...values.colors };
    for (const color of colors) next[color.id] = expression;
    onChange({ ...values, colors: next });
  };

  const tokenColors = model.tokenColors ?? [];
  const tokenSwatches =
    tokenColors.length > 0 && colors.length > 0 ? (
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.swatchScroll}
        contentContainerStyle={[styles.swatchRow, styles.tokenSwatchRow]}
        testID="token-swatches"
        keyboardShouldPersistTaps="handled"
      >
        {tokenColors.map((option, index) => {
          const selected =
            colors.length > 0 &&
            colors.every((color) => (values.colors[color.id] ?? color.token) === option.expression);
          const shortName = option.name.split('.').slice(-1)[0] ?? option.name;
          return (
            <Pressable
              key={option.expression}
              testID={`token-swatch-${index}`}
              accessibilityRole="button"
              accessibilityLabel={option.name}
              accessibilityState={{ selected }}
              hitSlop={{ top: 6, bottom: 6 }}
              style={[styles.tokenSwatchButton, selected && styles.tokenSwatchButtonActive]}
              onPress={() => applyTokenColor(option.expression)}
            >
              <View style={[styles.tokenSwatchDot, { backgroundColor: option.value }]} />
              <Text
                testID={`token-swatch-name-${index}`}
                style={[styles.tokenSwatchLabel, { maxWidth: scaledSize(TOKEN_NAME_WIDTH, fontScale) }]}
                numberOfLines={1}
              >
                {shortName}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    ) : null;

  const swatches = (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.swatchScroll}
      contentContainerStyle={styles.swatchRow}
      testID="style-swatches"
      keyboardShouldPersistTaps="handled"
    >
      {colors.map((color, index) => {
        const shown = shownColor(model, color, values.colors[color.id]);
        const isSelected = selected?.id === color.id;
        return (
          <Pressable
            key={color.id}
            testID={`color-chip-${index}`}
            accessibilityRole="button"
            accessibilityLabel={`${ROLE_LABELS[color.role]} ${shown.display}`}
            accessibilityState={{ selected: isSelected }}
            style={[styles.swatchButton, isSelected && styles.swatchButtonActive]}
            onPress={() => setWheelId((current) => (current === color.id ? null : color.id))}
          >
            <View style={[styles.swatch, { backgroundColor: shown.value ?? '#000000' }]} />
          </Pressable>
        );
      })}
    </ScrollView>
  );

  const wheel = selected ? (
    <ColorWheel
      value={shownColor(model, selected, values.colors[selected.id]).value ?? '#000000'}
      onChange={(hex) => setColor(selected.id, hex)}
      label={ROLE_LABELS[selected.role]}
      disabled={disabled}
      onCommit={() => setWheelId(null)}
    />
  ) : null;

  const borderWidth = values.borderWidth ?? model.borderWidth?.value ?? 0;
  const radius = values.radius ?? model.radius?.value ?? 0;
  const radiusToken = snapNumberToken(radius, model.tokenRadius);
  const radiusShown = radiusToken?.value ?? radius;
  const shadowOn = values.shadow ?? model.shadow?.value ?? false;

  return (
    <View style={styles.wrap}>
      <View style={styles.strip} testID="style-props">
        {STYLE_PROPS.map((item) => {
          const active = prop === item;
          const meta = PROP_META[item];
          return (
            <Pressable
              key={item}
              testID={`style-prop-${item}`}
              accessibilityRole="button"
              accessibilityLabel={meta.label}
              accessibilityState={{ selected: active }}
              style={[styles.propButton, active && styles.propButtonActive]}
              onPress={() => pickProp(item)}
            >
              <Icon name={meta.icon} size={20} color="#FFFFFF" />
            </Pressable>
          );
        })}
      </View>

      {prop === 'shadow' ? (
        <View style={styles.row}>
          <Pressable
            testID="style-shadow-toggle"
            accessibilityRole="switch"
            accessibilityLabel="Show shadow"
            accessibilityState={{ checked: shadowOn }}
            style={[styles.controlButton, shadowOn && styles.controlButtonActive, disabled && styles.disabled]}
            disabled={disabled || !model.shadow}
            onPress={() => onChange({ ...values, shadow: !shadowOn })}
          >
            <Icon name="shadow" size={20} color="#FFFFFF" />
          </Pressable>
        </View>
      ) : prop === 'radius' ? (
        <View style={styles.row}>
          <Icon name="radius" size={18} color="#D1D5DB" />
          <Slider
            value={radiusShown}
            min={RADIUS_RANGE.min}
            max={RADIUS_RANGE.max}
            step={1}
            disabled={disabled || !model.radius}
            testID="slider-radius"
            accessibilityLabel="Corner radius slider"
            onChange={(value) => onChange({ ...values, radius: value })}
          />
          <Text testID="adjust-value-radius" style={[styles.value, { width: scaledSize(VALUE_WIDTH, fontScale) }]}>
            {radiusShown}
          </Text>
        </View>
      ) : prop === 'border' ? (
        <>
          {colors.length === 0 ? (
            <Text testID="adjust-color-empty" style={styles.hint}>
              No border colour was found in this component's styles.
            </Text>
          ) : wheel ? (
            wheel
          ) : (
            <>
              {tokenSwatches}
              {swatches}
            </>
          )}
          <View style={styles.row}>
            <Icon name="border" size={18} color="#D1D5DB" />
            <Slider
              value={borderWidth}
              min={BORDER_WIDTH_RANGE.min}
              max={BORDER_WIDTH_RANGE.max}
              step={1}
              disabled={disabled || !model.borderWidth}
              testID="slider-border-width"
              accessibilityLabel="Border width slider"
              onChange={(value) => onChange({ ...values, borderWidth: value })}
            />
            <Text testID="adjust-value-border-width" style={[styles.value, { width: scaledSize(VALUE_WIDTH, fontScale) }]}>
              {borderWidth}
            </Text>
          </View>
        </>
      ) : colors.length === 0 ? (
        <Text testID="adjust-color-empty" style={styles.hint}>
          No {prop === 'fill' ? 'background' : 'text'} colour was found in this component's styles.
        </Text>
      ) : wheel ? (
        wheel
      ) : (
        <>
          {tokenSwatches}
          {swatches}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  tokenSwatchButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 8,
    minHeight: 32,
    borderRadius: 16,
    backgroundColor: '#1F2937',
    borderWidth: 2,
    borderColor: 'transparent',
  },
  tokenSwatchButtonActive: {
    borderColor: '#FF5A1F',
  },
  tokenSwatchDot: {
    width: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#FFFFFF33',
  },
  tokenSwatchLabel: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '600',
  },
  wrap: {
    gap: 6,
  },
  strip: {
    flexDirection: 'row',
    gap: 6,
  },
  propButton: {
    flex: 1,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: '#1F2937',
  },
  propButtonActive: {
    backgroundColor: '#FF5A1F',
  },
  swatchScroll: {
    flexGrow: 0,
  },
  swatchRow: {
    flexDirection: 'row',
    gap: 6,
  },
  tokenSwatchRow: {
    paddingVertical: 6,
  },
  swatchButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 22,
    backgroundColor: '#1F2937',
  },
  swatchButtonActive: {
    borderWidth: 2,
    borderColor: '#FF5A1F',
  },
  swatch: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#6B7280',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  controlButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: '#1F2937',
  },
  controlButtonActive: {
    backgroundColor: '#FF5A1F',
  },
  disabled: {
    opacity: 0.5,
  },
  value: {
    color: '#E5E7EB',
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'right',
  },
  hint: {
    color: '#9CA3AF',
    fontSize: 12,
  },
});

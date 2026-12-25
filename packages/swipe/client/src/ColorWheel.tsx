import { useMemo, useRef } from 'react';
import { PanResponder, StyleSheet, Text, View } from 'react-native';
import { Icon } from './Icon';
import { hexToHsv, hsvToHex, wheelColorAfter, wheelColorAt, wheelPositionFor, type WheelAction } from './colorWheelMath';
import { monoFont } from './monoFont';
import { Slider } from './Slider';

type ColorWheelProps = {
  value: string;
  onChange: (hex: string) => void;
  label: string;
  disabled?: boolean;
  onCommit?: () => void;
};

const VIEW_SIZE = 104;
const PAD = 5;
const WHEEL_SIZE = VIEW_SIZE - PAD * 2;
const THUMB_SIZE = 18;
const DOT_SIZE = 8;
const SATURATION_RINGS = [0.25, 0.5, 0.75, 1];
const HUE_STEPS = 12;
const WHEEL_ACTIONS: { name: WheelAction; label: string }[] = [
  { name: 'increment', label: 'Next hue' },
  { name: 'decrement', label: 'Previous hue' },
  { name: 'more-saturated', label: 'More saturated' },
  { name: 'less-saturated', label: 'Less saturated' },
];

function wheelDots(): Array<{ key: string; color: string; left: number; top: number }> {
  const dots: Array<{ key: string; color: string; left: number; top: number }> = [];
  const center = PAD + WHEEL_SIZE / 2;
  for (const saturation of SATURATION_RINGS) {
    for (let step = 0; step < HUE_STEPS; step += 1) {
      const hue = (step * 360) / HUE_STEPS;
      const angle = (hue * Math.PI) / 180;
      const radius = saturation * (WHEEL_SIZE / 2);
      dots.push({
        key: `${saturation}-${step}`,
        color: hsvToHex({ h: hue, s: saturation, v: 1 }),
        left: center + Math.cos(angle) * radius - DOT_SIZE / 2,
        top: center + Math.sin(angle) * radius - DOT_SIZE / 2,
      });
    }
  }
  return dots;
}

const DOTS = wheelDots();

export function ColorWheel({ value, onChange, label, disabled = false, onCommit }: ColorWheelProps) {
  const hsv = hexToHsv(value) ?? { h: 0, s: 0, v: 1 };
  const hueRef = useRef(hsv.h);
  const saturationRef = useRef(hsv.s);
  const brightnessRef = useRef(hsv.v);
  if (hsv.s > 0.001) {
    hueRef.current = hsv.h;
    saturationRef.current = hsv.s;
  }
  if (hsv.v > 0.001) brightnessRef.current = hsv.v;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;
  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;

  const update = (x: number, y: number) => {
    if (disabledRef.current) return;
    const brightness = brightnessRef.current > 0.001 ? brightnessRef.current : 1;
    onChangeRef.current(wheelColorAt(x - PAD, y - PAD, WHEEL_SIZE, brightness));
  };
  const wheelPan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => !disabledRef.current,
        onMoveShouldSetPanResponder: () => !disabledRef.current,
        onPanResponderGrant: (event) => update(event.nativeEvent.locationX, event.nativeEvent.locationY),
        onPanResponderMove: (event) => update(event.nativeEvent.locationX, event.nativeEvent.locationY),
        onPanResponderRelease: () => onCommitRef.current?.(),
        onPanResponderTerminate: () => onCommitRef.current?.(),
      }),
    [],
  );

  const stepColor = (action: WheelAction) => {
    if (disabled) return;
    onChange(wheelColorAfter(action, { h: hueRef.current, s: hsv.s, v: hsv.v || 1 }));
  };

  const thumb = wheelPositionFor(value, WHEEL_SIZE);
  return (
    <View style={styles.wrap} testID="color-wheel-block">
      <View
        testID="color-wheel"
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={`${label} color wheel`}
        accessibilityState={{ disabled }}
        accessibilityValue={{
          text: `Hue ${Math.round(hueRef.current)}, saturation ${Math.round(hsv.s * 100)} percent`,
        }}
        accessibilityActions={WHEEL_ACTIONS}
        onAccessibilityAction={(event) => stepColor(event.nativeEvent.actionName as WheelAction)}
        style={styles.wheel}
        {...wheelPan.panHandlers}
      >
        {DOTS.map((dot) => (
          <View
            key={dot.key}
            pointerEvents="none"
            style={[styles.dot, { backgroundColor: dot.color, left: dot.left, top: dot.top }]}
          />
        ))}
        <View
          pointerEvents="none"
          testID="color-wheel-thumb"
          style={[
            styles.thumb,
            {
              backgroundColor: value,
              left: PAD + thumb.x - THUMB_SIZE / 2,
              top: PAD + thumb.y - THUMB_SIZE / 2,
            },
          ]}
        />
      </View>
      <View style={styles.brightnessRow}>
        <Icon name="brightness" size={16} color="#9CA3AF" />
        <Slider
          value={hsv.v}
          min={0}
          max={1}
          step={0.01}
          disabled={disabled}
          testID="color-brightness"
          accessibilityLabel={`${label} brightness`}
          onCommit={onCommit}
          onChange={(next) => {
            onChangeRef.current(hsvToHex({ h: hueRef.current, s: saturationRef.current, v: next }));
          }}
        />
        <Text testID="color-hex" style={styles.hex}>
          {value.toUpperCase()}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    gap: 2,
  },
  wheel: {
    width: VIEW_SIZE,
    height: VIEW_SIZE,
  },
  dot: {
    position: 'absolute',
    width: DOT_SIZE,
    height: DOT_SIZE,
    borderRadius: DOT_SIZE / 2,
  },
  thumb: {
    position: 'absolute',
    width: THUMB_SIZE,
    height: THUMB_SIZE,
    borderRadius: THUMB_SIZE / 2,
    borderWidth: 2,
    borderColor: '#FFFFFF',
  },
  brightnessRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'stretch',
    paddingHorizontal: 4,
  },
  hex: {
    minWidth: 58,
    textAlign: 'right',
    color: '#E5E7EB',
    fontSize: 11,
    fontFamily: monoFont(),
  },
});

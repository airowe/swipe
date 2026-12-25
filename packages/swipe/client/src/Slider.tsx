import { useMemo, useRef } from 'react';
import { PanResponder, StyleSheet, View } from 'react-native';
import { adjustableProps } from './adjustable';
import { sliderPositionFromValue, sliderSteppedValue, sliderValueFromPosition } from './sliderMath';

type SliderProps = {
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
  testID: string;
  accessibilityLabel: string;
  disabled?: boolean;
  fillColor?: string;
  onCommit?: () => void;
};

export function Slider({
  value,
  min,
  max,
  step,
  onChange,
  testID,
  accessibilityLabel,
  disabled = false,
  fillColor = '#FF5A1F',
  onCommit,
}: SliderProps) {
  const widthRef = useRef(0);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;
  const onCommitRef = useRef(onCommit);
  onCommitRef.current = onCommit;
  const rangeRef = useRef({ min, max, step });
  rangeRef.current = { min, max, step };
  const update = (x: number) => {
    if (disabledRef.current) return;
    const range = rangeRef.current;
    onChangeRef.current(sliderValueFromPosition(x, widthRef.current, range.min, range.max, range.step));
  };
  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => !disabledRef.current,
        onMoveShouldSetPanResponder: () => !disabledRef.current,
        onPanResponderGrant: (event) => update(event.nativeEvent.locationX),
        onPanResponderMove: (event) => update(event.nativeEvent.locationX),
        onPanResponderRelease: () => onCommitRef.current?.(),
        onPanResponderTerminate: () => onCommitRef.current?.(),
      }),
    [],
  );
  const percent = Math.round(sliderPositionFromValue(value, min, max) * 100);
  return (
    <View
      testID={testID}
      {...adjustableProps((direction) => onChange(sliderSteppedValue(value, min, max, step, direction)), disabled)}
      accessibilityLabel={accessibilityLabel}
      accessibilityValue={Number.isInteger(step) ? { min, max, now: Math.round(value) } : { min: 0, max: 100, now: percent }}
      style={styles.track}
      onLayout={(event) => {
        widthRef.current = event.nativeEvent.layout.width;
      }}
      {...panResponder.panHandlers}
    >
      <View pointerEvents="none" style={[styles.fill, { width: `${percent}%`, backgroundColor: fillColor }]} />
      <View pointerEvents="none" style={[styles.knob, { left: `${percent}%` }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    flex: 1,
    height: 44,
    justifyContent: 'center',
  },
  fill: {
    position: 'absolute',
    left: 0,
    height: 6,
    borderRadius: 3,
  },
  knob: {
    position: 'absolute',
    width: 20,
    height: 20,
    marginLeft: -10,
    borderRadius: 10,
    backgroundColor: '#FFFFFF',
  },
});

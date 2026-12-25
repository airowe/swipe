import { useMemo, useRef } from 'react';
import { PanResponder, StyleSheet, View } from 'react-native';
import { adjustableProps } from './adjustable';
import { opacityFromPosition } from './designOverlay';
import { sliderSteppedValue } from './sliderMath';

type OpacitySliderProps = {
  value: number;
  onChange: (value: number) => void;
};

export function OpacitySlider({ value, onChange }: OpacitySliderProps) {
  const widthRef = useRef(0);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const update = (x: number) => {
    onChangeRef.current(opacityFromPosition(x, widthRef.current));
  };
  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: (event) => update(event.nativeEvent.locationX),
        onPanResponderMove: (event) => update(event.nativeEvent.locationX),
      }),
    [],
  );
  const percent = Math.round(value * 100);
  return (
    <View
      testID="overlay-slider"
      {...adjustableProps((direction) => onChange(sliderSteppedValue(value, 0, 1, 0.01, direction)))}
      accessibilityLabel="Overlay opacity"
      accessibilityValue={{ min: 0, max: 100, now: percent }}
      style={styles.track}
      onLayout={(event) => {
        widthRef.current = event.nativeEvent.layout.width;
      }}
      {...panResponder.panHandlers}
    >
      <View pointerEvents="none" style={[styles.fill, { width: `${percent}%` }]} />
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
    right: 0,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#FF5A1F',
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

import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { ViewRef } from '../measureRef';

type QuantityStepperProps = {
  value: number;
  onChange: (next: number) => void;
  ref?: ViewRef;
};

export function QuantityStepper({ value, onChange, ref }: QuantityStepperProps) {
  return (
    <View ref={ref} style={styles.row}>
      <Pressable
        accessibilityLabel="Decrease quantity"
        style={styles.button}
        onPress={() => onChange(Math.max(1, value - 1))}
      >
        <Text style={styles.buttonText}>−</Text>
      </Pressable>
      <Text style={styles.value}>{value}</Text>
      <Pressable
        accessibilityLabel="Increase quantity"
        style={styles.button}
        onPress={() => onChange(value + 1)}
      >
        <Text style={styles.buttonText}>+</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  button: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F3F4F6',
  },
  buttonText: {
    fontSize: 18,
    fontWeight: '600',
    color: '#111827',
  },
  value: {
    minWidth: 20,
    textAlign: 'center',
    fontSize: 16,
    fontWeight: '700',
    color: '#111827',
  },
});

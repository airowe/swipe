import { StyleSheet, Text, View } from 'react-native';
import type { ViewRef } from '../measureRef';

type BadgeProps = {
  label: string;
  ref?: ViewRef;
};

export function Badge({ label, ref }: BadgeProps) {
  return (
    <View ref={ref} style={styles.badge}>
      <Text style={styles.text}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: '#FDE68A',
  },
  text: {
    fontSize: 11,
    fontWeight: '700',
    color: '#78350F',
    letterSpacing: 0.4,
    textTransform: 'uppercase',
  },
});

import { StyleSheet, Text, View } from 'react-native';
import type { ViewRef } from '../measureRef';

type HeaderProps = {
  ref?: ViewRef;
};

export function Header({ ref }: HeaderProps) {
  return (
    <View ref={ref} style={styles.header}>
      <Text style={styles.eyebrow}>SWIPE SHOP</Text>
      <Text style={styles.title}>Small things, well made.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    paddingTop: 12,
    paddingBottom: 4,
    gap: 4,
  },
  eyebrow: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 1.6,
    color: '#FF5A1F',
  },
  title: {
    fontSize: 28,
    fontWeight: '800',
    color: '#111827',
  },
});

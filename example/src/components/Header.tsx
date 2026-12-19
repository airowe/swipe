import { StyleSheet, Text, View } from 'react-native';
import type { ViewRef } from '../measureRef';
import { useTheme } from '../themeRuntime';

type HeaderProps = {
  ref?: ViewRef;
};

export function Header({ ref }: HeaderProps) {
  const { colors } = useTheme();
  return (
    <View ref={ref} style={styles.header}>
      <Text style={[styles.eyebrow, { color: colors.accent }]}>SWIPE SHOP</Text>
      <Text style={[styles.title, { color: colors.text }]}>Small things, well made.</Text>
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
  },
  title: {
    fontSize: 28,
    fontWeight: '800',
  },
});

import { StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../themeRuntime';

type TotalBarProps = {
  total: number;
  itemCount: number;
};

export function TotalBar({ total, itemCount }: TotalBarProps) {
  const { colors } = useTheme();
  return (
    <View style={[styles.bar, { backgroundColor: colors.surfaceAlt }]}>
      <Text style={[styles.count, { color: colors.textMuted }]}>{itemCount} items</Text>
      <Text style={[styles.total, { color: colors.text }]}>${total}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 12,
  },
  count: {
    fontSize: 14,
    fontWeight: '600',
  },
  total: {
    fontSize: 18,
    fontWeight: '800',
  },
});

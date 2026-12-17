import { StyleSheet, Text, View } from 'react-native';

type TotalBarProps = {
  total: number;
  itemCount: number;
};

export function TotalBar({ total, itemCount }: TotalBarProps) {
  return (
    <View style={styles.bar}>
      <Text style={styles.count}>{itemCount} items</Text>
      <Text style={styles.total}>${total}</Text>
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
    backgroundColor: '#F3F4F6',
  },
  count: {
    fontSize: 14,
    fontWeight: '600',
    color: '#4B5563',
  },
  total: {
    fontSize: 18,
    fontWeight: '800',
    color: '#111827',
  },
});

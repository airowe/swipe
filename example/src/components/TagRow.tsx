import { StyleSheet, Text, View } from 'react-native';

const TAGS = ['New in', 'Small batch', 'Gift ready'];

export function TagRow() {
  return (
    <View style={styles.row}>
      {TAGS.map((tag) => (
        <Text key={tag} style={styles.tag}>
          {tag}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  tag: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: '#F3F4F6',
    color: '#374151',
    fontSize: 12,
    fontWeight: '700',
  },
});

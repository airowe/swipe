import { StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../themeRuntime';

const TAGS = ['New in', 'Small batch', 'Gift ready'];

export function TagRow() {
  const { colors } = useTheme();
  return (
    <View style={styles.row}>
      {TAGS.map((tag) => (
        <Text key={tag} style={[styles.tag, { backgroundColor: colors.surfaceAlt, color: colors.textMuted }]}>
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
    fontSize: 12,
    fontWeight: '700',
  },
});

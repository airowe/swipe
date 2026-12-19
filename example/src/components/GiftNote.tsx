import { StyleSheet, Text, TextInput, View } from 'react-native';
import type { ViewRef } from '../measureRef';
import { useTheme } from '../themeRuntime';

type GiftNoteProps = {
  value: string;
  onChange: (next: string) => void;
  ref?: ViewRef;
};

export function GiftNote({ value, onChange, ref }: GiftNoteProps) {
  const { colors } = useTheme();
  return (
    <View ref={ref} style={styles.wrap}>
      <Text style={[styles.label, { color: colors.text }]}>Gift note</Text>
      <TextInput
        testID="gift-note-input"
        value={value}
        onChangeText={onChange}
        placeholder="Add a note for the gift…"
        placeholderTextColor={colors.textMuted}
        style={[
          styles.input,
          { borderColor: colors.border, color: colors.text, backgroundColor: colors.surface },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: 6,
  },
  label: {
    fontSize: 13,
    fontWeight: '700',
  },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
  },
});

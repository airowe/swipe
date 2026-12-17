import { StyleSheet, Text, TextInput, View } from 'react-native';
import type { ViewRef } from '../measureRef';

type GiftNoteProps = {
  value: string;
  onChange: (next: string) => void;
  ref?: ViewRef;
};

export function GiftNote({ value, onChange, ref }: GiftNoteProps) {
  return (
    <View ref={ref} style={styles.wrap}>
      <Text style={styles.label}>Gift note</Text>
      <TextInput
        testID="gift-note-input"
        value={value}
        onChangeText={onChange}
        placeholder="Add a note for the gift…"
        placeholderTextColor="#9CA3AF"
        style={styles.input}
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
    color: '#374151',
  },
  input: {
    borderWidth: 1,
    borderColor: '#E5E7EB',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    color: '#111827',
    backgroundColor: '#FFFFFF',
  },
});

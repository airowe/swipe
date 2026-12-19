import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../themeRuntime';

export function AboutScreen() {
  const { colors } = useTheme();
  const [taps, setTaps] = useState(0);
  return (
    <View style={[styles.screen, { backgroundColor: colors.background }]}>
      <Text style={[styles.title, { color: colors.text }]}>About Swipe Shop</Text>
      <Text style={[styles.body, { color: colors.textMuted }]}>
        Small things, well made. The tap counter below shows when the navigator resets screen state.
      </Text>
      <Pressable
        testID="about-tap"
        style={[styles.button, { backgroundColor: colors.accent }]}
        onPress={() => setTaps((count) => count + 1)}
      >
        <Text style={[styles.buttonText, { color: colors.accentText }]}>Tapped {taps} times</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    padding: 20,
    gap: 12,
  },
  title: {
    fontSize: 24,
    fontWeight: '800',
  },
  body: {
    fontSize: 15,
    lineHeight: 21,
  },
  button: {
    alignSelf: 'flex-start',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 12,
  },
  buttonText: {
    fontSize: 14,
    fontWeight: '700',
  },
});

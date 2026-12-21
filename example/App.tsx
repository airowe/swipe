import { Fragment } from 'react';
import { StatusBar } from 'expo-status-bar';
import { SwipeProvider } from 'expo-swipe/expo';
import { pickReferenceImage } from './src/attachImage';
import { RootLayout } from './src/RootLayout';
import { applyThemeExports, useTheme } from './src/themeRuntime';
import { useVoiceRecorder } from './src/voiceRecorder';

function isDark(hex: string): boolean {
  const value = hex.replace('#', '');
  const full =
    value.length === 3
      ? value
          .split('')
          .map((char) => char + char)
          .join('')
      : value;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return false;
  const r = Number.parseInt(full.slice(0, 2), 16);
  const g = Number.parseInt(full.slice(2, 4), 16);
  const b = Number.parseInt(full.slice(4, 6), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 < 128;
}

const SwipeRoot = __DEV__ ? SwipeProvider : Fragment;

export default function App() {
  const voice = useVoiceRecorder();
  const { colors } = useTheme();
  return (
    <SwipeRoot pickImage={pickReferenceImage} voice={voice} applyTheme={applyThemeExports}>
      <StatusBar style={isDark(colors.background) ? 'light' : 'dark'} />
      <RootLayout />
    </SwipeRoot>
  );
}

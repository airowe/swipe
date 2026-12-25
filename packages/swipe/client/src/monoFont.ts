import { Platform } from 'react-native';

// Android has no Menlo and would fall back to a proportional font.
export function monoFont(): string {
  return Platform.OS === 'android' ? 'monospace' : 'Menlo';
}

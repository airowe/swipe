import { useWindowDimensions } from 'react-native';

// The phone's text size setting: 1 is normal, 3.571 the largest on iOS. Updates when it changes.
export function useFontScale(): number {
  return useWindowDimensions().fontScale;
}

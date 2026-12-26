import { useEffect, useState } from 'react';
import { Dimensions, Keyboard, Platform, type KeyboardMetrics } from 'react-native';

// The tallest Android navigation bar, with three buttons.
const MAX_NAVIGATION_BAR = 48;

// Android leaves the navigation bar out of the keyboard's height, but apps draw
// behind that bar. A larger gap is another app below this one in split screen.
function heightFromScreenBottom({ height, screenY }: KeyboardMetrics): number {
  if (Platform.OS !== 'android') return height;
  const navigationBar = Dimensions.get('screen').height - screenY - height;
  return navigationBar > 0 && Math.round(navigationBar) <= MAX_NAVIGATION_BAR ? height + navigationBar : height;
}

// Android only reports the keyboard after it has moved, so the "will" events never arrive there.
export function useKeyboardHeight(): number {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const phase = Platform.OS === 'ios' ? 'Will' : 'Did';
    const show = Keyboard.addListener(`keyboard${phase}Show`, (event) =>
      setHeight(heightFromScreenBottom(event.endCoordinates)),
    );
    const hide = Keyboard.addListener(`keyboard${phase}Hide`, () => setHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return height;
}

class AnimatedValue {
  value: unknown;
  constructor(value: unknown) {
    this.value = value;
  }
  setValue(value: unknown) {
    this.value = value;
  }
}

const subscription = () => ({ remove: () => {} });

type KeyboardListener = (event: { endCoordinates: { height: number } }) => void;
const keyboardListeners = new Map<string, Set<KeyboardListener>>();

export function emitKeyboard(eventName: string, height: number): void {
  for (const listener of keyboardListeners.get(eventName) ?? []) listener({ endCoordinates: { height } });
}

// What a screen reader was asked to say, in order.
export const announcements: string[] = [];

export const reactNativeStub = {
  AccessibilityInfo: {
    isReduceMotionEnabled: async () => false,
    addEventListener: subscription,
    announceForAccessibilityWithOptions: (text: string) => void announcements.push(text),
  },
  ActivityIndicator: 'ActivityIndicator',
  Animated: {
    Value: AnimatedValue,
    ValueXY: AnimatedValue,
    View: 'Animated.View',
    spring: () => ({ start: () => {} }),
  },
  Dimensions: { get: () => ({ width: 390, height: 844 }) },
  Image: 'Image',
  Keyboard: {
    addListener: (eventName: string, listener: KeyboardListener) => {
      const listeners = keyboardListeners.get(eventName) ?? new Set();
      keyboardListeners.set(eventName, listeners.add(listener));
      return { remove: () => void listeners.delete(listener) };
    },
    dismiss: () => {},
  },
  Linking: { getInitialURL: async () => null, addEventListener: subscription },
  NativeModules: {},
  PanResponder: { create: (config: Record<string, unknown>) => ({ panHandlers: config }) },
  Platform: { OS: 'ios' },
  Pressable: 'Pressable',
  ScrollView: 'ScrollView',
  StatusBar: {},
  StyleSheet: { create: <T>(styles: T) => styles, absoluteFill: {} },
  Text: 'Text',
  TextInput: 'TextInput',
  UIManager: {},
  View: 'View',
};

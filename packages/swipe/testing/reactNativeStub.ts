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

export const reactNativeStub = {
  AccessibilityInfo: {
    isReduceMotionEnabled: async () => false,
    addEventListener: subscription,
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
  Keyboard: { addListener: subscription, dismiss: () => {} },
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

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

type KeyboardListener = (event: { endCoordinates: { height: number; screenY: number } }) => void;
const keyboardListeners = new Map<string, Set<KeyboardListener>>();

export function emitKeyboard(eventName: string, height: number, screenY = currentWindow.height - height): void {
  for (const listener of keyboardListeners.get(eventName) ?? []) listener({ endCoordinates: { height, screenY } });
}

// What a screen reader was asked to say, in order.
export const announcements: string[] = [];

type Window = { width: number; height: number; scale: number; fontScale: number };
const DEFAULT_WINDOW: Window = { width: 390, height: 844, scale: 3, fontScale: 1 };
let currentWindow = DEFAULT_WINDOW;

// Changes the phone's screen or text size. With no argument, puts the defaults back.
export function setWindow(change: Partial<Window> = {}): void {
  currentWindow = { ...DEFAULT_WINDOW, ...change };
}

type BackListener = () => boolean | null | undefined;
let backListeners: BackListener[] = [];

// Presses Android's back button: the newest listener is asked first, and the
// result says whether one took it. If none did, the app would close.
export function pressBack(): boolean {
  return [...backListeners].reverse().some((listener) => listener() === true);
}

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
  BackHandler: {
    addEventListener: (_eventName: string, listener: BackListener) => {
      backListeners = [...backListeners, listener];
      return { remove: () => void (backListeners = backListeners.filter((other) => other !== listener)) };
    },
  },
  Dimensions: { get: () => currentWindow },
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
  useWindowDimensions: () => currentWindow,
};

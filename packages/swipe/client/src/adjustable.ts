import type { AccessibilityActionEvent, ViewProps } from 'react-native';

export type StepDirection = 1 | -1;

const STEP_ACTIONS = [
  { name: 'increment', label: 'Increase' },
  { name: 'decrement', label: 'Decrease' },
];

// Lets VoiceOver and TalkBack reach a view that is moved by dragging, and move it one step at a time.
export function adjustableProps(onStep: (direction: StepDirection) => void, disabled = false): ViewProps {
  return {
    accessible: true,
    accessibilityRole: 'adjustable',
    accessibilityState: { disabled },
    accessibilityActions: STEP_ACTIONS,
    onAccessibilityAction: (event: AccessibilityActionEvent) => {
      if (disabled) return;
      if (event.nativeEvent.actionName === 'increment') onStep(1);
      if (event.nativeEvent.actionName === 'decrement') onStep(-1);
    },
  };
}

// A button drawn as a plain view: VoiceOver taps it with onAccessibilityTap, TalkBack with the activate action.
export function activateProps(label: string, onActivate: () => void): ViewProps {
  return {
    accessible: true,
    accessibilityRole: 'button',
    accessibilityLabel: label,
    onAccessibilityTap: onActivate,
    accessibilityActions: [{ name: 'activate', label }],
    onAccessibilityAction: (event: AccessibilityActionEvent) => {
      if (event.nativeEvent.actionName === 'activate') onActivate();
    },
  };
}

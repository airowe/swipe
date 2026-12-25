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

export function sliderValueFromPosition(
  x: number,
  width: number,
  min: number,
  max: number,
  step: number,
): number {
  if (width <= 0 || max <= min) return min;
  const fraction = Math.min(1, Math.max(0, x / width));
  const raw = min + fraction * (max - min);
  const steps = Math.round((raw - min) / step);
  return Math.min(max, Math.max(min, Math.round((min + steps * step) * 100) / 100));
}

const STEPS_ACROSS_RANGE = 20;

// One screen reader step: about a twentieth of the range, in whole steps of the slider.
export function sliderSteppedValue(value: number, min: number, max: number, step: number, direction: 1 | -1): number {
  const jump = Math.max(1, Math.round((max - min) / STEPS_ACROSS_RANGE / step)) * step;
  return Math.min(max, Math.max(min, Math.round((value + direction * jump) * 100) / 100));
}

export function sliderPositionFromValue(value: number, min: number, max: number): number {
  if (max <= min) return 0;
  return Math.min(1, Math.max(0, (value - min) / (max - min)));
}

export const IMAGE_FOCUS_OPTIONS = ['Colors', 'Layout', 'Typography', 'Everything'] as const;

export type ImageFocus = (typeof IMAGE_FOCUS_OPTIONS)[number];

const FOCUS_INSTRUCTION: Record<ImageFocus, string> = {
  Colors: 'Take the colors from the reference image.',
  Layout: 'Take the layout from the reference image.',
  Typography: 'Take the typography from the reference image.',
  Everything: 'Take everything from the reference image.',
};

export function withImageFocus(text: string, focus: ImageFocus | null): string {
  const trimmed = text.trim();
  if (!focus) return trimmed;
  return `${FOCUS_INSTRUCTION[focus]} ${trimmed}`;
}

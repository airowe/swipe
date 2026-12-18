export const INPUT_MODES = ['Type', 'Speak', 'Image', 'Link'] as const;

export type InputMode = (typeof INPUT_MODES)[number];

export function modeAfterTranscription(transcript: string): InputMode {
  return transcript.trim().length > 0 ? 'Type' : 'Speak';
}

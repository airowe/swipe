export const INPUT_MODES = ['Keyboard', 'Microphone', 'Photo', 'Camera', 'Link', 'Inspiration', 'OpenUi'] as const;

export type InputMode = (typeof INPUT_MODES)[number];

export function modeAfterTranscription(transcript: string): InputMode {
  return transcript.trim().length > 0 ? 'Keyboard' : 'Microphone';
}

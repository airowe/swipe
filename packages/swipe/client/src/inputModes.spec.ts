import { describe, expect, it } from 'bun:test';
import { INPUT_MODES, modeAfterTranscription } from './inputModes';

describe('INPUT_MODES', () => {
  it('lists the seven inputs in order', () => {
    expect(INPUT_MODES).toEqual(['Keyboard', 'Microphone', 'Photo', 'Camera', 'Link', 'Inspiration', 'OpenUi']);
  });
});

describe('modeAfterTranscription', () => {
  it('switches to Keyboard when a transcript was captured', () => {
    expect(modeAfterTranscription('make it warmer')).toBe('Keyboard');
  });

  it('stays on Microphone when nothing was heard', () => {
    expect(modeAfterTranscription('')).toBe('Microphone');
    expect(modeAfterTranscription('   ')).toBe('Microphone');
  });
});

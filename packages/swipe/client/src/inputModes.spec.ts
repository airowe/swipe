import { describe, expect, it } from 'bun:test';
import { INPUT_MODES, modeAfterTranscription } from './inputModes';

describe('INPUT_MODES', () => {
  it('lists the four modes in order', () => {
    expect(INPUT_MODES).toEqual(['Type', 'Speak', 'Image', 'Link']);
  });
});

describe('modeAfterTranscription', () => {
  it('switches to Type when a transcript was captured', () => {
    expect(modeAfterTranscription('make it warmer')).toBe('Type');
  });

  it('stays on Speak when nothing was heard', () => {
    expect(modeAfterTranscription('')).toBe('Speak');
    expect(modeAfterTranscription('   ')).toBe('Speak');
  });
});

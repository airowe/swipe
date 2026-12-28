import { describe, expect, it } from 'bun:test';
import { bottomOffset, cleanTranscript, errorMessage, firstReadyText, instanceTag, repeatRequest, showRetry, showToggleRow, transcriptionNotice, warmingText } from './panelText';
import { initialState, previewReducer, type PreviewState } from './previewState';

const SERVER = 'http://127.0.0.1:4318';

describe('errorMessage', () => {
  it.each([
    'Network request failed',
    'fetch failed',
    'Unable to connect',
    'connect ECONNREFUSED 127.0.0.1:4318',
  ])('explains how to fix an unreachable server for %p', (raw) => {
    const message = errorMessage(new Error(raw), SERVER);
    expect(message).toBe(
      `Can't reach the Swipe server at ${SERVER}. Is it running? On a phone, start it with npx expo-swipe --lan on the same Wi-Fi.`,
    );
  });

  it('strips the internal prefix from server errors', () => {
    expect(errorMessage(new Error('Swipe: redesign failed: complaint is required'), SERVER)).toBe(
      'complaint is required',
    );
    expect(errorMessage(new Error('Swipe: keep failed: Card.tsx changed'), SERVER)).toBe(
      'Card.tsx changed',
    );
    expect(
      errorMessage(new Error('Swipe: transcription failed: whisper-cli is not installed'), SERVER),
    ).toBe('whisper-cli is not installed');
    expect(
      errorMessage(new Error('Swipe: link failed: Local and private addresses are not allowed.'), SERVER),
    ).toBe('Local and private addresses are not allowed.');
  });

  it.each([
    ['Swipe: Mobbin search failed: Mobbin rate limit reached. Try again later.', 'Mobbin rate limit reached. Try again later.'],
    ['Swipe: Mobbin image failed: unknown Mobbin screen', 'unknown Mobbin screen'],
    ['Swipe: Open UI search failed: Open UI catalog request timed out', 'Open UI catalog request timed out'],
    [
      'Swipe: Reusables search failed: React Native Reusables did not answer in time',
      'React Native Reusables did not answer in time',
    ],
    ['Swipe: Luce search failed: Luce did not answer in time', 'Luce did not answer in time'],
  ])('strips the Mobbin prefix from %p', (raw, expected) => {
    expect(errorMessage(new Error(raw), SERVER)).toBe(expected);
  });

  it.each([
    'redesign',
    'polling',
    'keep',
    'health',
    'transcription',
    'link',
    'insert',
    'new screen',
    'delete',
    'adjust inspect',
    'adjust preview',
    'adjust keep',
    'app inspect',
    'app job',
    'pairing',
  ])('shows only the reason when "%s" fails', (action) => {
    expect(errorMessage(new Error(`Swipe: ${action} failed: writing app/a.tsx failed: disk full`), SERVER)).toBe(
      'writing app/a.tsx failed: disk full',
    );
  });

  it('drops the package name from an answer the client could not use', () => {
    expect(errorMessage(new Error('Swipe: server did not return a job id'), SERVER)).toBe(
      'server did not return a job id',
    );
  });

  it('explains a rejected token', () => {
    expect(
      errorMessage(new Error('Swipe: redesign failed: unauthorized: missing or invalid token'), SERVER),
    ).toBe(
      'Swipe server rejected the token. Restart npx expo-swipe --lan and reload the app. If you paired with a link, open a new link from the computer running Swipe.',
    );
  });

  it('falls back to the raw message for unknown errors', () => {
    expect(errorMessage(new Error('something odd'), SERVER)).toBe('something odd');
    expect(errorMessage('plain string', SERVER)).toBe('plain string');
  });
});

describe('firstReadyText', () => {
  it.each([
    [2444, 'first in 2.4s'],
    [2500, 'first in 2.5s'],
    [5133, 'first in 5.1s'],
  ])('formats %d ms as %p', (ms, expected) => {
    expect(firstReadyText(ms)).toBe(expected);
  });

  it('returns null when no timing was recorded', () => {
    expect(firstReadyText(null)).toBeNull();
  });
});

describe('warmingText', () => {
  it('tells the user how many workers are warm', () => {
    expect(warmingText(2, 8)).toBe('Warming up the model… 2 of 8 workers ready');
  });
});

describe('showRetry', () => {
  function stateWith(patch: Partial<PreviewState>): PreviewState {
    return { ...initialState, ...patch };
  }

  it('offers a retry when the stream failed or came back empty', () => {
    expect(showRetry(stateWith({ status: 'error', error: 'boom' }))).toBe(true);
    expect(showRetry(stateWith({ status: 'ready', versions: [] }))).toBe(true);
  });

  it('does not offer a retry when the agent asked a clarifying question', () => {
    expect(showRetry(stateWith({ status: 'ready', versions: [], question: 'Which part?' }))).toBe(false);
  });

  it('does not offer a retry while busy or when there are versions to swipe', () => {
    expect(showRetry(stateWith({ status: 'streaming' }))).toBe(false);
    expect(showRetry(stateWith({ status: 'keeping' }))).toBe(false);
    const withVersion = previewReducer(
      stateWith({ status: 'streaming' }),
      {
        type: 'version',
        jobId: 'j',
        dropped: 0,
        version: {
          index: 0,
          code: '',
          source: '',
          signature: '',
          name: 'Card',
          direction: 'Bold',
        },
      },
    );
    expect(showRetry(previewReducer(withVersion, { type: 'done', jobId: 'j', dropped: 0 }))).toBe(false);
  });
});

describe('transcriptionNotice', () => {
  it('shows the transcription time for a transcript', () => {
    expect(transcriptionNotice({ text: 'make it warmer', durationMs: 1240 })).toBe(
      'Transcribed in 1.2s',
    );
  });

  it('asks to try again when nothing was heard', () => {
    expect(transcriptionNotice({ text: '   ', durationMs: 400 })).toBe(
      'No speech detected — try again.',
    );
    expect(transcriptionNotice({ text: '[BLANK_AUDIO]', durationMs: 400 })).toBe(
      'No speech detected — try again.',
    );
    expect(transcriptionNotice({ text: '(wind blowing)', durationMs: 700 })).toBe(
      'No speech detected — try again.',
    );
    expect(transcriptionNotice({ text: '(phone chimes) (sighs)', durationMs: 900 })).toBe(
      'No speech detected — try again.',
    );
  });
});

describe('cleanTranscript', () => {
  it('treats whisper silence markers as no speech', () => {
    expect(cleanTranscript(' [BLANK_AUDIO] ')).toBe('');
    expect(cleanTranscript('[SILENCE]')).toBe('');
  });

  it('treats whisper sound annotations as no speech', () => {
    expect(cleanTranscript('(wind blowing)')).toBe('');
    expect(cleanTranscript(' (background noise) ')).toBe('');
    expect(cleanTranscript('(silence)')).toBe('');
    expect(cleanTranscript('(phone chimes) (sighs)')).toBe('');
    expect(cleanTranscript('[BLANK_AUDIO] [SILENCE]')).toBe('');
  });

  it('strips sound annotations around real speech', () => {
    expect(cleanTranscript('(crickets chirping) make the card warmer. (crickets chirping)')).toBe(
      'make the card warmer.',
    );
    expect(cleanTranscript('(wind blowing) make it  warmer')).toBe('make it warmer');
  });

  it('keeps real speech trimmed', () => {
    expect(cleanTranscript('  make it warmer ')).toBe('make it warmer');
  });
});

describe('repeatRequest', () => {
  it('resends the last request text even after the chat box was cleared', () => {
    expect(repeatRequest('make it warmer')).toBe('make it warmer');
  });

  it('trims the request before resending it', () => {
    expect(repeatRequest('  make it warmer \n')).toBe('make it warmer');
  });

  it.each([null, '', '   '])('has nothing to resend for %p', (last) => {
    expect(repeatRequest(last)).toBeNull();
  });
});

describe('showToggleRow', () => {
  it('hides the Swipe and App buttons while a kept card is up', () => {
    expect(showToggleRow({ appActionActive: false, kept: true })).toBe(false);
  });

  it('hides the buttons while an app-level job panel is open', () => {
    expect(showToggleRow({ appActionActive: true, kept: false })).toBe(false);
  });

  it('shows the buttons otherwise', () => {
    expect(showToggleRow({ appActionActive: false, kept: false })).toBe(true);
  });
});

describe('bottomOffset', () => {
  it('rests above the home indicator when the keyboard is closed', () => {
    expect(bottomOffset(0)).toBe(24);
  });

  it('lifts the bottom stack above the keyboard', () => {
    expect(bottomOffset(336)).toBe(344);
  });
});

describe('instanceTag', () => {
  it('shows a count only when the component appears more than once', () => {
    expect(instanceTag('ProductCard', 3)).toBe('ProductCard x3');
    expect(instanceTag('ProductCard', 2)).toBe('ProductCard x2');
    expect(instanceTag('ProductCard', 1)).toBe('ProductCard');
    expect(instanceTag('ProductCard', 0)).toBe('ProductCard');
  });
});

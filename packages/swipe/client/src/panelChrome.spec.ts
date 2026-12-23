import { describe, expect, it } from 'bun:test';
import { appStatusText, readyStatusText, showNavigationNote, voiceHint, type AppStatusInput } from './panelChrome';

const ONE_LINE_LIMIT = 40;
const KEEPING_FILE = 'src/theme.ts';

describe('readyStatusText', () => {
  it.each([
    [1, '1 version ready'],
    [4, '4 versions ready'],
  ])('counts %p ready versions', (count, expected) => {
    expect(readyStatusText(count, false)).toBe(expected);
  });

  it('asks for a reply when a question came back instead of versions', () => {
    expect(readyStatusText(0, true)).toBe('Reply above to continue');
  });

  it('says nothing came back in one short line', () => {
    const text = readyStatusText(0, false);
    expect(text).toBe('No usable versions. Try again.');
    expect(text.length).toBeLessThanOrEqual(ONE_LINE_LIMIT);
  });
});

describe('voiceHint', () => {
  it.each([
    { available: false, recording: false, expected: 'Voice unavailable' },
    { available: true, recording: true, expected: 'Recording…' },
    { available: true, recording: false, expected: null },
  ])('available=$available recording=$recording → $expected', ({ available, recording, expected }) => {
    expect(voiceHint(available, recording)).toBe(expected);
  });
});

describe('appStatusText', () => {
  const base: AppStatusInput = { kind: 'Theme', status: 'idle', readyCount: 0, keepingFile: KEEPING_FILE };

  it('names the file while keeping', () => {
    expect(appStatusText({ ...base, status: 'keeping', readyCount: 2 })).toBe(`Writing ${KEEPING_FILE}…`);
  });

  it.each([
    ['Theme', 'Asking for four themes…'],
    ['Navigation', 'Asking for four layouts…'],
  ] as const)('says what %p is waiting for while streaming', (kind, expected) => {
    expect(appStatusText({ ...base, kind, status: 'streaming' })).toBe(expected);
  });

  it('stays quiet once versions are ready, since the header counter shows them', () => {
    expect(appStatusText({ ...base, status: 'ready', readyCount: 3 })).toBeNull();
  });

  it('says nothing came back in one short line', () => {
    const text = appStatusText({ ...base, status: 'ready', readyCount: 0 });
    expect(text).toBe('No usable versions came back.');
    expect(text?.length ?? 0).toBeLessThanOrEqual(ONE_LINE_LIMIT);
  });

  it.each(['idle', 'error', 'kept'] as const)('shows nothing when %p', (status) => {
    expect(appStatusText({ ...base, status })).toBeNull();
  });
});

describe('showNavigationNote', () => {
  it.each([
    { kind: 'Navigation', readyCount: 0, expected: true },
    { kind: 'Navigation', readyCount: 1, expected: false },
    { kind: 'Theme', readyCount: 0, expected: false },
  ] as const)('$kind with $readyCount ready → $expected', ({ kind, readyCount, expected }) => {
    expect(showNavigationNote(kind, readyCount)).toBe(expected);
  });
});

import { afterEach, describe, expect, it } from 'bun:test';
import { isComponentName } from './insertClient';
import {
  FALLBACK_COMPONENT_NAME,
  MAX_DERIVED_NAME_CHARS,
  MAX_DERIVED_NAME_WORDS,
  componentNameFromTitle,
  searchOpenUi,
} from './openUiClient';
import { clearPairing, getPairing, setPairing } from './pairing';

const SERVER_URL = 'http://mac:4318';
const TOKEN = 'secret';
const UNAUTHORIZED = 401;
const BAD_GATEWAY = 502;

type Call = { url: string; init: RequestInit };

function recordingFetch(body: unknown, status = 200): { fetchFn: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { fetchFn, calls };
}

const baseEntry = { id: 'e1', title: 'Toggle', app: 'Linear', category: 'forms', tags: ['a'], description: 'A toggle' };

afterEach(() => {
  clearPairing();
});

describe('searchOpenUi', () => {
  it('posts with the auth header and turns previews into data URIs', async () => {
    const { fetchFn, calls } = recordingFetch({
      entries: [
        { ...baseEntry, preview: { base64: 'aGVsbG8=', mimeType: 'image/png' } },
        { ...baseEntry, id: 'e2', category: null, tags: [] },
      ],
    });
    const entries = await searchOpenUi(
      SERVER_URL,
      { query: 'toggle', category: 'forms', limit: 12 },
      fetchFn,
      TOKEN,
    );
    expect(entries).toEqual([
      { ...baseEntry, previewUri: 'data:image/png;base64,aGVsbG8=' },
      { ...baseEntry, id: 'e2', category: null, tags: [] },
    ]);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${SERVER_URL}/openui/search`);
    expect(calls[0].init.method).toBe('POST');
    expect(calls[0].init.headers).toEqual({
      'content-type': 'application/json',
      'x-swipe-token': TOKEN,
    });
    expect(JSON.parse(calls[0].init.body as string)).toEqual({
      query: 'toggle',
      category: 'forms',
      limit: 12,
    });
  });

  it('sends an empty object and omits the token header for empty input', async () => {
    const { fetchFn, calls } = recordingFetch({ entries: [] });
    expect(await searchOpenUi(SERVER_URL, {}, fetchFn)).toEqual([]);
    expect(calls[0].init.headers).toEqual({ 'content-type': 'application/json' });
    expect(JSON.parse(calls[0].init.body as string)).toEqual({});
  });

  it.each([
    ['non-string base64', { base64: 1, mimeType: 'image/png' }],
    ['empty base64', { base64: '', mimeType: 'image/png' }],
    ['text/html', { base64: 'aGk=', mimeType: 'text/html' }],
    ['image/webp', { base64: 'aGk=', mimeType: 'image/webp' }],
    ['suffixed mime', { base64: 'aGk=', mimeType: 'image/png; x=y' }],
    ['non-string mime', { base64: 'aGk=', mimeType: 5 }],
  ])('drops the preview for %s', async (_label, preview) => {
    const { fetchFn } = recordingFetch({ entries: [{ ...baseEntry, preview }] });
    expect(await searchOpenUi(SERVER_URL, {}, fetchFn)).toEqual([baseEntry]);
  });

  it('keeps jpeg previews', async () => {
    const { fetchFn } = recordingFetch({
      entries: [{ ...baseEntry, preview: { base64: 'aGk=', mimeType: 'image/jpeg' } }],
    });
    const [entry] = await searchOpenUi(SERVER_URL, {}, fetchFn);
    expect(entry.previewUri).toBe('data:image/jpeg;base64,aGk=');
  });

  it('keeps only string tags and treats non-array tags as empty', async () => {
    const { fetchFn } = recordingFetch({
      entries: [
        { ...baseEntry, tags: ['a', 1, null, 'b'] },
        { ...baseEntry, id: 'e2', tags: 'nope' },
        { ...baseEntry, id: 'e3', category: 7 },
      ],
    });
    const entries = await searchOpenUi(SERVER_URL, {}, fetchFn);
    expect(entries.map((entry) => entry.tags)).toEqual([['a', 'b'], [], ['a']]);
    expect(entries[2].category).toBeNull();
  });

  it('drops malformed entries', async () => {
    const { fetchFn } = recordingFetch({
      entries: [
        { ...baseEntry, id: 1 },
        { ...baseEntry, title: undefined },
        { ...baseEntry, app: undefined },
        { ...baseEntry, description: undefined },
        null,
        'x',
        baseEntry,
      ],
    });
    expect(await searchOpenUi(SERVER_URL, {}, fetchFn)).toEqual([baseEntry]);
  });

  it('surfaces the server error and clears pairing on 401', async () => {
    setPairing({ serverUrl: SERVER_URL, token: TOKEN });
    const { fetchFn } = recordingFetch({ error: 'Pairing token rejected.' }, UNAUTHORIZED);
    const error = await searchOpenUi(SERVER_URL, {}, fetchFn, TOKEN).catch((caught: unknown) => caught);
    expect((error as Error).message).toBe('Swipe: Open UI search failed: Pairing token rejected.');
    expect(getPairing()).toBeNull();
  });

  it('falls back to the status code when the error body is not JSON', async () => {
    const fetchFn = (async () => new Response('nope', { status: BAD_GATEWAY })) as unknown as typeof fetch;
    await expect(searchOpenUi(SERVER_URL, {}, fetchFn)).rejects.toThrow(
      'Swipe: Open UI search failed: HTTP 502',
    );
  });

  it('throws when the response has no entries array', async () => {
    const { fetchFn } = recordingFetch({});
    await expect(searchOpenUi(SERVER_URL, {}, fetchFn)).rejects.toThrow(
      'Swipe: Open UI search failed: server did not return entries',
    );
  });
});

describe('componentNameFromTitle', () => {
  it.each([
    ['Drag plus into list create row', 'DragPlusIntoList'],
    ['List Item Accordion Expand Interaction', 'ListItemAccordionExpand'],
    ['Segmented Control Navigation Tabs', 'SegmentedControl'],
    ['Onboarding Carousel 3 Pagination Dots', 'OnboardingCarousel'],
    ['Habit Streak Chart 2 Weekly', 'HabitStreakChart'],
    ['#1 Habit Streak Counter Widget', 'Ui1HabitStreakCounter'],
    ['...!!! Fancy Toggle', 'FancyToggle'],
    ['1 2 3 4 5', 'Ui1'],
    ['dark mode switch', 'DarkModeSwitch'],
    ['iOS style toggle', 'IOSStyleToggle'],
    ['Card (hover) -- expanded!', 'CardHoverExpanded'],
    ['pull-to-refresh_spinner', 'PullToRefreshSpinner'],
    ['3D card flip', 'Ui3DCardFlip'],
    ['360° Spinner', 'Ui360Spinner'],
    ['Step 2 Of 3', 'Step2Of3'],
    ['Café Menü Bar', 'CafMenBar'],
    ['日本語', FALLBACK_COMPONENT_NAME],
    ['', FALLBACK_COMPONENT_NAME],
    ['   ', FALLBACK_COMPONENT_NAME],
    ['!!! ---', FALLBACK_COMPONENT_NAME],
  ])('names %p as %p', (title, expected) => {
    expect(componentNameFromTitle(title)).toBe(expected);
  });

  it('keeps only the first words of a long title', () => {
    const name = componentNameFromTitle('alpha bravo charlie delta echo foxtrot golf hotel india');
    expect(name).toBe('AlphaBravoCharlieDelta');
    expect(name.length).toBeLessThanOrEqual(MAX_DERIVED_NAME_CHARS);
  });

  it('keeps a title of exactly the word cap whole', () => {
    const words = Array.from({ length: MAX_DERIVED_NAME_WORDS }, (_, index) => `w${index}`);
    expect(componentNameFromTitle(words.join(' '))).toBe(words.map((word) => `W${word.slice(1)}`).join(''));
    expect(componentNameFromTitle([...words, 'extra'].join(' '))).toBe(words.map((word) => `W${word.slice(1)}`).join(''));
  });

  it('keeps trailing digits of a title it did not cut', () => {
    expect(componentNameFromTitle('Step 2 Of 3')).toBe('Step2Of3');
  });

  it('allows a name of exactly the cap', () => {
    const word = 'a'.repeat(MAX_DERIVED_NAME_CHARS - 1);
    const name = componentNameFromTitle(`${word} b c`);
    expect(name).toBe(`A${'a'.repeat(MAX_DERIVED_NAME_CHARS - 2)}B`);
    expect(name).toHaveLength(MAX_DERIVED_NAME_CHARS);
  });

  it('counts the digit prefix toward the cap', () => {
    const name = componentNameFromTitle(`1${'a'.repeat(60)}`);
    expect(name).toHaveLength(MAX_DERIVED_NAME_CHARS);
    expect(name.startsWith('Ui1')).toBe(true);
  });

  it('does not count the digit prefix as a word', () => {
    expect(componentNameFromTitle('3 Step Progress Ring Large')).toBe('Ui3StepProgressRing');
  });

  it('hard-cuts a single word over the cap', () => {
    const name = componentNameFromTitle('x'.repeat(100));
    expect(name).toBe(`X${'x'.repeat(MAX_DERIVED_NAME_CHARS - 1)}`);
  });

  it('names two titles that share their first words the same', () => {
    expect(componentNameFromTitle('List Item Accordion Expand Interaction')).toBe(
      componentNameFromTitle('List Item Accordion Expand Collapse'),
    );
  });

  it.each([
    'Drag plus into list',
    '3D card flip',
    '日本語',
    'x'.repeat(100),
    '9'.repeat(100),
    'a-b_c d',
    '1 2 3 4 5',
    '#1 Habit Streak Counter Widget',
    'List Item Accordion Expand Interaction',
    '',
  ])('always produces a valid component name for %p', (title) => {
    const name = componentNameFromTitle(title);
    expect(isComponentName(name)).toBe(true);
    expect(name.length).toBeLessThanOrEqual(MAX_DERIVED_NAME_CHARS);
  });
});

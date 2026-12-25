import { describe, expect, it } from 'bun:test';
import { INPUT_MODES } from './inputModes';
import { PILL_TOOLS, type PillTool } from './pillState';
import type { PreviewStatus } from './previewState';
import { bottomOffset } from './panelText';
import {
  INPUT_MODE_BUTTONS,
  PILL_BOTTOM,
  PILL_FRAME_HEIGHT,
  PILL_MIN_CONTENT_HEIGHT,
  PILL_TOOL_BUTTONS,
  SCREEN_FORM_TOP,
  STRIP_GAP,
  STRIP_MAX_TEXT_SCALE,
  STRIP_ROW_HEIGHT,
  adjustSurfacesShown,
  askGates,
  bottomPanelMaxHeight,
  canSwipeVersions,
  chromeCoverHeight,
  pillBottomOffset,
  pillContentMaxHeight,
  screenFormFrameHeight,
  screenFormMaxHeight,
  showRequestChips,
  stripHeight,
  stripLabelLines,
  stripNavHeight,
  visibleInputModes,
  type AdjustSurfaceInput,
  type AskGateInput,
  type RequestChipsInput,
} from './redesignPanelLayout';
import { textHeight } from './textScale';

const KEYBOARD = 300;
const PILL_HEIGHT = 120;
const NORMAL_TEXT = 1;
const LARGEST_TEXT = 3.571;
const STRIP = stripHeight(NORMAL_TEXT) + STRIP_GAP;

describe('INPUT_MODE_BUTTONS', () => {
  it('has one button per input mode, in the same order', () => {
    expect(INPUT_MODE_BUTTONS.map((button) => button.mode)).toEqual([...INPUT_MODES]);
  });

  it('keeps the input test IDs and labels', () => {
    expect(INPUT_MODE_BUTTONS.map(({ testID, label }) => [testID, label])).toEqual([
      ['mode-keyboard', 'Keyboard input'],
      ['mode-microphone', 'Microphone input'],
      ['mode-photo', 'Photo input'],
      ['mode-camera', 'Camera input'],
      ['mode-link', 'Link input'],
      ['mode-inspiration', 'Mobbin inspiration'],
      ['mode-openui', 'Open UI reference'],
    ]);
  });
});

describe('visibleInputModes', () => {
  it('shows every input when Mobbin is enabled', () => {
    expect(visibleInputModes(true)).toEqual([...INPUT_MODE_BUTTONS]);
  });

  it('hides only the Mobbin inspiration input when Mobbin is off', () => {
    expect(visibleInputModes(false).map((button) => button.mode)).toEqual(
      INPUT_MODES.filter((mode) => mode !== 'Inspiration'),
    );
  });
});

describe('PILL_TOOL_BUTTONS', () => {
  it('has one button per pill tool, labelled with the tool name', () => {
    expect(PILL_TOOL_BUTTONS.map(({ tool, label }) => [tool, label])).toEqual(
      PILL_TOOLS.map((tool) => [tool, tool]),
    );
  });
});

describe('pillBottomOffset', () => {
  it.each<[string, number, boolean, number]>([
    ['resting', 0, false, PILL_BOTTOM],
    ['above the strip', 0, true, bottomOffset(0) + STRIP],
    ['above the keyboard', KEYBOARD, false, KEYBOARD + 8],
    ['above the keyboard and strip', KEYBOARD, true, KEYBOARD + 8 + STRIP],
  ])('sits %s', (_label, keyboardHeight, versionsActive, expected) => {
    expect(pillBottomOffset(keyboardHeight, versionsActive, NORMAL_TEXT)).toBe(expected);
  });
});

describe('stripHeight', () => {
  it.each([
    { fontScale: 0.823, nav: 44, lines: 1, height: 110 },
    { fontScale: 1, nav: 44, lines: 1, height: 110 },
    { fontScale: 1.353, nav: 48, lines: 1, height: 114 },
    { fontScale: 2, nav: 107, lines: 2, height: 173 },
    { fontScale: 3.1, nav: 107, lines: 2, height: 173 },
    { fontScale: LARGEST_TEXT, nav: 107, lines: 2, height: 173 },
  ])('has room for the version name and its time at $fontScale', ({ fontScale, nav, lines, height }) => {
    const shown = Math.min(fontScale, STRIP_MAX_TEXT_SCALE);
    expect(stripLabelLines(fontScale)).toBe(lines);
    expect(stripNavHeight(fontScale)).toBe(nav);
    expect(nav).toBeGreaterThanOrEqual(textHeight(14, shown, lines) + textHeight(11, shown));
    expect(nav).toBeGreaterThanOrEqual(STRIP_ROW_HEIGHT);
    expect(stripHeight(fontScale)).toBe(height);
  });
});

describe('chromeCoverHeight', () => {
  it.each<[boolean, boolean, number]>([
    [false, false, 0],
    [false, true, 0],
    [true, false, PILL_HEIGHT],
    [true, true, PILL_HEIGHT + STRIP],
  ])('visible=%p versionsActive=%p covers %p', (visible, versionsActive, expected) => {
    expect(chromeCoverHeight(visible, PILL_HEIGHT, versionsActive, NORMAL_TEXT)).toBe(expected);
  });

  it('covers a taller strip at large text', () => {
    const covered = chromeCoverHeight(true, PILL_HEIGHT, true, LARGEST_TEXT);
    expect(covered).toBe(PILL_HEIGHT + stripHeight(LARGEST_TEXT) + STRIP_GAP);
  });
});

describe('canSwipeVersions', () => {
  const versions = (count: number) => Array.from({ length: count }, () => ({}) as never);

  it.each<[PreviewStatus, boolean]>([
    ['streaming', true],
    ['ready', true],
    ['error', true],
    ['idle', false],
    ['keeping', false],
    ['kept', false],
  ])('with two versions while %p: %p', (status, expected) => {
    expect(canSwipeVersions({ status, versions: versions(2) })).toBe(expected);
  });

  it.each([0, 1])('never with %p version(s)', (count) => {
    expect(canSwipeVersions({ status: 'ready', versions: versions(count) })).toBe(false);
  });
});

describe('askGates', () => {
  const open: AskGateInput = {
    status: 'idle',
    warming: false,
    linking: false,
    recording: false,
    transcribing: false,
    complaint: 'Make it blue',
    linkInput: 'https://example.com',
    addImageReady: false,
    focusChosen: true,
  };

  it('leaves everything open for a ready composer', () => {
    expect(askGates(open)).toEqual({ inputLocked: false, sendDisabled: false, linkSendDisabled: false });
  });

  it.each<[string, Partial<AskGateInput>]>([
    ['streaming', { status: 'streaming' }],
    ['keeping', { status: 'keeping' }],
    ['kept', { status: 'kept' }],
    ['warming', { warming: true }],
    ['linking', { linking: true }],
  ])('locks input and both sends while %s', (_label, change) => {
    expect(askGates({ ...open, ...change })).toEqual({
      inputLocked: true,
      sendDisabled: true,
      linkSendDisabled: true,
    });
  });

  it.each<[string, Partial<AskGateInput>]>([
    ['recording', { recording: true }],
    ['transcribing', { transcribing: true }],
  ])('locks input and send but not the link send while %s', (_label, change) => {
    expect(askGates({ ...open, ...change })).toEqual({
      inputLocked: true,
      sendDisabled: true,
      linkSendDisabled: false,
    });
  });

  it('disables send for a blank request', () => {
    expect(askGates({ ...open, complaint: '   ' }).sendDisabled).toBe(true);
  });

  it('allows a blank request when adding the photo', () => {
    expect(askGates({ ...open, complaint: '', addImageReady: true, focusChosen: false }).sendDisabled).toBe(false);
  });

  it('disables send until a focus is chosen for a reference image', () => {
    expect(askGates({ ...open, focusChosen: false }).sendDisabled).toBe(true);
  });

  it('disables the link send for a blank link', () => {
    expect(askGates({ ...open, linkInput: '  ' }).linkSendDisabled).toBe(true);
  });
});

describe('showRequestChips', () => {
  const fresh: RequestChipsInput = {
    suggestions: ['Make it bolder'],
    askOpen: true,
    inputMode: 'Keyboard',
    complaint: '',
    messageCount: 0,
    readyCount: 0,
    kept: false,
  };

  it('shows on a fresh Ask composer', () => {
    expect(showRequestChips(fresh)).toBe(true);
  });

  it.each<[string, Partial<RequestChipsInput>]>([
    ['there are no suggestions yet', { suggestions: null }],
    ['the suggestions are empty', { suggestions: [] }],
    ['Ask is closed', { askOpen: false }],
    ['another input is chosen', { inputMode: 'Link' }],
    ['a request is typed', { complaint: 'x' }],
    ['the chat has messages', { messageCount: 1 }],
    ['versions are ready', { readyCount: 1 }],
    ['a version was kept', { kept: true }],
  ])('hides when %s', (_label, change) => {
    expect(showRequestChips({ ...fresh, ...change })).toBe(false);
  });
});

describe('adjustSurfacesShown', () => {
  const styling: AdjustSurfaceInput = {
    adjustMode: true,
    kept: false,
    versionsActive: false,
    insertOpen: false,
    deleteMode: false,
    activeTool: 'Style',
    pillShowing: true,
  };

  it.each<[PillTool | null]>([['Style'], ['Scope'], ['More'], [null]])(
    'shows while Style owns the component and %p is open',
    (activeTool) => {
      expect(adjustSurfacesShown({ ...styling, activeTool })).toBe(true);
    },
  );

  it.each<[string, Partial<AdjustSurfaceInput>]>([
    ['outside adjust mode', { adjustMode: false }],
    ['after a keep', { kept: true }],
    ['while versions show', { versionsActive: true }],
    ['while inserting', { insertOpen: true }],
    ['while deleting', { deleteMode: true }],
    ['while Ask is open', { activeTool: 'Ask' }],
    ['when the pill is collapsed', { pillShowing: false }],
  ])('hides %s', (_label, change) => {
    expect(adjustSurfacesShown({ ...styling, ...change })).toBe(false);
  });
});

describe('pillContentMaxHeight', () => {
  const PHONE = { windowHeight: 844, topInset: 55 };
  const SMALL_PHONE = { windowHeight: 667, topInset: 28 };

  it.each([
    { name: 'phone', screen: PHONE, keyboardHeight: 0, versionsActive: false, expected: 601 },
    { name: 'phone, keyboard up', screen: PHONE, keyboardHeight: 336, versionsActive: false, expected: 349 },
    { name: 'small phone', screen: SMALL_PHONE, keyboardHeight: 0, versionsActive: false, expected: 451 },
    { name: 'small phone, keyboard up', screen: SMALL_PHONE, keyboardHeight: 260, versionsActive: false, expected: 275 },
    { name: 'small phone, versions showing', screen: SMALL_PHONE, keyboardHeight: 0, versionsActive: true, expected: 403 },
  ])('fits the pill between the status bar and what is under it: $name', (input) => {
    const { screen, keyboardHeight, versionsActive, expected } = input;
    const height = pillContentMaxHeight({ ...screen, keyboardHeight, versionsActive, fontScale: NORMAL_TEXT });
    expect(height).toBe(expected);
    const below = pillBottomOffset(keyboardHeight, versionsActive, NORMAL_TEXT);
    expect(screen.topInset + PILL_FRAME_HEIGHT + height + below).toBe(screen.windowHeight);
  });

  it.each([1, 1.353, 2, 3.1, LARGEST_TEXT])(
    'fits the pill between the status bar and a strip above the keyboard on a small phone at text size %p',
    (fontScale) => {
      const under = { keyboardHeight: 260, versionsActive: true, fontScale };
      const height = pillContentMaxHeight({ ...SMALL_PHONE, ...under });
      expect(height).toBeGreaterThanOrEqual(PILL_MIN_CONTENT_HEIGHT);
      const below = pillBottomOffset(under.keyboardHeight, true, fontScale);
      expect(SMALL_PHONE.topInset + PILL_FRAME_HEIGHT + height + below).toBe(SMALL_PHONE.windowHeight);
      expect(below).toBe(under.keyboardHeight + 8 + stripHeight(fontScale) + STRIP_GAP);
    },
  );

  it('always leaves room for one row of controls', () => {
    const landscape = { windowHeight: 320, topInset: 28, keyboardHeight: 220, versionsActive: false, fontScale: NORMAL_TEXT };
    expect(pillContentMaxHeight(landscape)).toBe(PILL_MIN_CONTENT_HEIGHT);
  });
});

describe('bottomPanelMaxHeight', () => {
  it('fits a panel between the status bar and the space under it', () => {
    const height = bottomPanelMaxHeight(667, 28);
    expect(height).toBe(615);
    expect(28 + height + bottomOffset(0)).toBe(667);
  });
});

describe('screenFormMaxHeight', () => {
  it.each([
    { name: 'phone', windowHeight: 844, keyboardHeight: 0, expected: 692 },
    { name: 'phone, keyboard up', windowHeight: 844, keyboardHeight: 336, expected: 372 },
    { name: 'small phone, keyboard up', windowHeight: 667, keyboardHeight: 260, expected: 271 },
  ])('fits the form between its top edge and what is under it: $name', ({ windowHeight, keyboardHeight, expected }) => {
    const height = screenFormMaxHeight(windowHeight, keyboardHeight, NORMAL_TEXT);
    expect(height).toBe(expected);
    const frame = screenFormFrameHeight(NORMAL_TEXT);
    expect(SCREEN_FORM_TOP + frame + height + bottomOffset(keyboardHeight)).toBe(windowHeight);
  });

  it.each([
    { fontScale: 1.353, header: 32, expected: 271 },
    { fontScale: 2, header: 38, expected: 265 },
    { fontScale: 3.1, header: 59, expected: 244 },
    { fontScale: LARGEST_TEXT, header: 68, expected: 235 },
  ])('leaves room for a taller title above the keyboard of a small phone at $fontScale', (input) => {
    const { fontScale, header, expected } = input;
    const [windowHeight, keyboardHeight] = [667, 260];
    const frame = screenFormFrameHeight(fontScale);
    expect(frame).toBe(2 * 12 + header + 8);
    expect(header).toBeGreaterThanOrEqual(textHeight(14, fontScale));
    expect(screenFormMaxHeight(windowHeight, keyboardHeight, fontScale)).toBe(expected);
    expect(SCREEN_FORM_TOP + frame + expected + bottomOffset(keyboardHeight)).toBe(windowHeight);
  });

  it('always leaves room for one row of controls', () => {
    expect(screenFormMaxHeight(320, 220, NORMAL_TEXT)).toBe(PILL_MIN_CONTENT_HEIGHT);
  });
});

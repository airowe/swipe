import { afterAll, afterEach, beforeAll, describe, expect, it, mock } from 'bun:test';
import { createElement, isValidElement, type ReactElement } from 'react';
import type { AdjustModel } from '../../shared/adjust';
import { initialAdjustValues } from '../../shared/adjust';
import { announcements, reactNativeStub, setWindow } from '../../testing/reactNativeStub';
import { renderHook } from '../../testing/renderHook';
import { dispatchMenu, getMenuState, resetMenuState } from './menuState';
import { initialState } from './previewState';
import type { ReferenceImage } from './referenceImage';
import { registerComponent } from './registry';
import type { SwipeMeta } from './types';

mock.module('react-native', () => reactNativeStub);
const { AdjustActions, StyleToolContent } = await import('./AdjustContent');
const { AskInputBox, InputModeBar, InputModeExtra, RequestChips } = await import('./AskComposer');
const { AttachedPreview, ImageModeSwitch, OpenUiChip } = await import('./AskReference');
const { AskStatusLines, AskStatusNotice } = await import('./AskStatus');
const { AppPanel } = await import('./AppPanel');
const { ChatLog } = await import('./ChatLog');
const { ColorWheel } = await import('./ColorWheel');
const { DeleteRow } = await import('./DeleteRow');
const { ResizeHandles } = await import('./FrameOverlays');
const { InsertPanel } = await import('./InsertPanel');
const { DiffSheet, KeptCard } = await import('./KeptResult');
const { LuceSearch } = await import('./LuceSearch');
const { MenuBubble } = await import('./MenuBubble');
const { MobbinSearch } = await import('./MobbinSearch');
const { MoreContent } = await import('./MoreContent');
const { OpacitySlider } = await import('./OpacitySlider');
const { OpenUiSearch } = await import('./OpenUiSearch');
const { SwipeOverlay } = await import('./Overlay');
const { STRIP_MAX_TEXT_SCALE, bottomPanelMaxHeight, stripHeight, stripLabelLines, stripNavHeight } = await import('./redesignPanelLayout');
const { PANEL } = await import('./redesignPanelStyles');
const { ReferenceInputs } = await import('./ReferenceInputs');
const { ReusablesSearch } = await import('./ReusablesSearch');
const { ScopeContent } = await import('./ScopeContent');
const { ScreenPanel } = await import('./ScreenPanel');
const { StyleControls, STYLE_PROPS } = await import('./StyleControls');
const { PillToolbar, SwipePill } = await import('./SwipePill');
const { VersionProbe } = await import('./VersionProbe');
const { VersionStrip } = await import('./VersionStrip');

const MIN_TARGET = 44;
const MIN_TEXT_CONTRAST = 4.5;
const MIN_ICON_CONTRAST = 3;
// An input without a fill of its own sits in a white composer.
const COMPOSER_BACKGROUND = '#FFFFFF';
const INTERACTIVE_HOSTS = ['Pressable', 'TextInput'];
const INTERACTIVE_ROLES = ['adjustable', 'button', 'radio', 'switch'];
const ignore = () => {};

type Props = Record<string, unknown>;
type Host = { type: string; props: Props; parents: Host[] };
type Surface = { hosts: () => Host[]; close: () => void };

// WCAG 2 contrast ratio of two #RRGGBB colours.
function contrast(first: string, second: string): number {
  const luminance = (hex: string) => {
    const [red, green, blue] = [1, 3, 5]
      .map((start) => parseInt(hex.slice(start, start + 2), 16) / 255)
      .map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  };
  const [light, dark] = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (light + 0.05) / (dark + 0.05);
}

function flatStyle(style: unknown): Props {
  return Object.assign({}, ...[style].flat(Infinity).filter(Boolean)) as Props;
}

// Renders an element and every function component inside it, keeping hook state between reads. A class
// component (an error boundary) shows its children.
function open(element: ReactElement): Surface {
  const rendered = new Map<string, ReturnType<typeof renderHook<unknown>>>();
  const collect = (node: unknown, path: string, into: Host[], parents: Host[]): void => {
    if (Array.isArray(node)) {
      node.forEach((child, index) => collect(child, `${path}.${index}`, into, parents));
      return;
    }
    if (!isValidElement(node)) return;
    const { type, props } = node as ReactElement<Props>;
    const key = `${path}/${String((type as { name?: string }).name ?? type)}:${node.key ?? ''}`;
    if (typeof type === 'function' && !type.prototype?.isReactComponent) {
      const body = () => (type as (props: Props) => unknown)(props);
      const existing = rendered.get(key);
      if (existing) existing.rerender(body);
      else rendered.set(key, renderHook(body));
      collect(rendered.get(key)?.current, key, into, parents);
      return;
    }
    const host = typeof type === 'string' ? { type, props, parents } : null;
    if (host) into.push(host);
    for (const value of Object.values(props)) collect(value, key, into, host ? [...parents, host] : parents);
  };
  return {
    hosts: () => {
      const into: Host[] = [];
      collect(element, '', into, []);
      return into;
    },
    close: () => rendered.forEach((hook) => hook.unmount()),
  };
}

function isInteractive({ type, props }: Host): boolean {
  return INTERACTIVE_HOSTS.includes(type) || INTERACTIVE_ROLES.includes(props.accessibilityRole as string);
}

type Slop = Partial<Record<'top' | 'bottom' | 'left' | 'right', number>>;

function slopOf(hitSlop: unknown): Required<Slop> {
  if (typeof hitSlop === 'number') return { top: hitSlop, bottom: hitSlop, left: hitSlop, right: hitSlop };
  return { top: 0, bottom: 0, left: 0, right: 0, ...(hitSlop as Slop | undefined) };
}

// The smallest touch target the styles promise. A width that comes from flex or text is not known here.
function targetSize(props: Props): { width: number | null; height: number } {
  const style = flatStyle(props.style);
  const slop = slopOf(props.hitSlop);
  const width = (style.width ?? style.minWidth) as number | undefined;
  const height = ((style.height ?? style.minHeight) as number | undefined) ?? 0;
  return {
    width: typeof width === 'number' ? width + slop.left + slop.right : null,
    height: height + slop.top + slop.bottom,
  };
}

function tooSmall(host: Host): boolean {
  const { width, height } = targetSize(host.props);
  return height < MIN_TARGET || (width !== null && width < MIN_TARGET);
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
const image: ReferenceImage = { base64: 'aGk=', mimeType: 'image/png', width: 10, height: 10 };
const meta: SwipeMeta = {
  id: 'src/Card.tsx#Card',
  file: '/app/src/Card.tsx',
  relativeFile: 'src/Card.tsx',
  name: 'Card',
  signature: '',
  imports: [],
};
const model: AdjustModel = {
  colors: (['background', 'text', 'accent'] as const).map((role) => ({
    id: `${role}:#FFFFFF`,
    role,
    value: '#FFFFFF',
    display: '#FFFFFF',
    literal: true,
    targets: [{ styleName: 'card', property: 'backgroundColor' }],
  })),
  spacingSupported: false,
  padding: null,
  gap: null,
  radius: null,
  width: null,
  height: null,
  borderWidth: null,
  shadow: null,
  reorder: { reorderable: false, reason: '' },
  tokenColors: [{ name: 'theme.colors.brand', value: '#FF0000', expression: 'theme.colors.brand' }],
};
const OPENUI_ENTRY = { id: 'entry-1', title: 'Card', app: 'Shop', description: '', tags: [] };
const frame = { left: 0, top: 0, width: 100, height: 100 };
const kept = { file: 'src/Card.tsx', diff: '' };
const server = { serverUrl: 'http://127.0.0.1:9', metroOrigin: null };
const search = (results: unknown[]) => ({ onSearch: async () => results as never, onChoose: async () => {} });
const referenceInputs = {
  ...server,
  testIDPrefix: 'insert',
  pickImage: async () => null,
  mobbinEnabled: true,
  reference: { kind: 'photo' as const, image },
  onReferenceChange: ignore,
  sheet: 'Link' as const,
  onSheetChange: ignore,
};
const inputBox = {
  inputRef: { current: null },
  attached: null,
  complaint: '',
  onComplaintChange: ignore,
  linkInput: '',
  onLinkInputChange: ignore,
  addImageReady: false,
  inputLocked: false,
  sendDisabled: false,
  linkSendDisabled: false,
  busy: false,
  linking: false,
  onSubmit: ignore,
};
const inputExtra = {
  voiceAvailable: true,
  recording: false,
  transcribing: false,
  onToggleVoice: ignore,
  mobbinEnabled: true,
  onSearchInspiration: async () => [],
  onChooseInspiration: async () => {},
  onSearchOpenUi: async () => [],
  onChooseOpenUi: ignore,
};
const attached = {
  image,
  imageFocus: null,
  onFocusChange: ignore,
  matchDisabled: false,
  onMatch: ignore,
  overlayVisible: true,
  onToggleOverlay: ignore,
  overlayOpacity: 0.5,
  onOpacityChange: ignore,
  onRemove: ignore,
};
const strip = {
  positionStyle: {},
  label: '1 of 4 · Bold',
  firstReady: '',
  canSwipe: true,
  onMove: ignore,
  moreDisabled: false,
  onMore: ignore,
  keeping: false,
  onDiscard: ignore,
  onKeep: ignore,
};
const scope = {
  ...server,
  meta,
  prepareVersion: async () => null,
  mobbinEnabled: true,
  instanceCount: 3,
  onToggleWhole: ignore,
  insertOpen: false,
  insertBlocked: false,
  onInsertOpenChange: ignore,
  onInsertShowingChange: ignore,
};
const pill = {
  dock: 'bottom' as const,
  onMoveDock: ignore,
  anchorStyle: {},
  pillX: 0 as never,
  pillY: 0 as never,
  contentMaxHeight: 300,
  onHeightChange: ignore,
  backgroundPanHandlers: {},
  handlePanHandlers: {},
  toolbar: createElement(PillToolbar, { activeTool: 'Ask', onPress: ignore }),
};
const status = { pool: null, relativeFile: 'src/Card.tsx', unreachable: null, notice: null, onRetry: ignore };

const styleTool = {
  componentName: 'Card',
  loading: false,
  error: null,
  model: null,
  values: initialAdjustValues(),
  onChange: ignore,
  keeping: false,
  notice: null,
};

type Case = { name: string; element: () => ReactElement; prepare?: (surface: Surface) => Promise<void> };

const byTestID = (surface: Surface, testID: string) =>
  surface.hosts().find(({ props }) => props.testID === testID)?.props ?? {};

async function press(surface: Surface, testID: string): Promise<void> {
  (byTestID(surface, testID).onPress as () => void)();
  await settle();
}

async function runSearch(surface: Surface): Promise<void> {
  const input = () =>
    surface.hosts().find(({ type, props }) => type === 'TextInput' && String(props.testID).endsWith('-query'))?.props ?? {};
  (input().onChangeText as (text: string) => void)('card');
  await settle();
  (input().onSubmitEditing as () => void)();
  await settle();
}

const chooseOpenUi = (toggle: string) => async (surface: Surface) => {
  await press(surface, toggle);
  await runSearch(surface);
  await press(surface, `openui-result-${OPENUI_ENTRY.id}`);
};

const CASES: Case[] = [
  { name: 'pill', element: () => createElement(SwipePill, { ...pill, children: null }) },
  { name: 'More', element: () => createElement(MoreContent, { dock: 'top', onMoveDock: ignore, onCollapse: ignore, onHide: ignore }) },
  ...[false, true].map((scopeWhole) => ({
    name: `Scope, whole app ${scopeWhole}`,
    element: () => createElement(ScopeContent, { ...scope, scopeWhole }),
  })),
  {
    name: 'Add component form',
    element: () => createElement(InsertPanel, { ...scope, onDismiss: ignore, pickImage: async () => null }),
  },
  {
    name: 'Add component form with a chosen snippet',
    element: () => createElement(InsertPanel, { ...scope, onDismiss: ignore, pickImage: async () => null }),
    prepare: chooseOpenUi('insert-openui-toggle'),
  },
  {
    name: 'Add component options',
    element: () => createElement(InsertPanel, { ...scope, onDismiss: ignore, pickImage: async () => null }),
    prepare: (surface) => press(surface, 'insert-options'),
  },
  ...STYLE_PROPS.map((prop) => ({
    name: `Style ${prop}`,
    element: () => createElement(StyleControls, { model, values: initialAdjustValues(), onChange: ignore, disabled: false }),
    prepare: (surface: Surface) => press(surface, `style-prop-${prop}`),
  })),
  { name: 'colour wheel', element: () => createElement(ColorWheel, { value: '#FF0000', onChange: ignore, label: 'Text' }) },
  { name: 'overlay opacity', element: () => createElement(OpacitySlider, { value: 0.5, onChange: ignore }) },
  { name: 'request chips', element: () => createElement(RequestChips, { suggestions: ['Bolder title'], onChoose: ignore }) },
  ...(['Keyboard', 'Link'] as const).map((inputMode) => ({
    name: `Ask input, ${inputMode}`,
    element: () => createElement(AskInputBox, { ...inputBox, inputMode }),
  })),
  { name: 'input modes', element: () => createElement(InputModeBar, { inputMode: 'Keyboard', mobbinEnabled: true, attaching: false, onPick: ignore }) },
  { name: 'voice', element: () => createElement(InputModeExtra, { ...inputExtra, inputMode: 'Microphone' }) },
  { name: 'image use', element: () => createElement(ImageModeSwitch, { mode: 'add', onChange: ignore }) },
  ...[false, true].map((focusNeeded) => ({
    name: `attached image, focus ${focusNeeded}`,
    element: () => createElement(AttachedPreview, { ...attached, focusNeeded }),
  })),
  { name: 'Open UI chip', element: () => createElement(OpenUiChip, { label: 'Card', onRemove: ignore }) },
  { name: 'retry', element: () => createElement(AskStatusLines, { ...status, preview: { ...initialState, status: 'error', error: 'Failed' } }) },
  { name: 'version strip', element: () => createElement(VersionStrip, strip) },
  { name: 'kept card', element: () => createElement(KeptCard, { kept, bottom: 24, onViewDiff: ignore, onDone: ignore }) },
  { name: 'diff', element: () => createElement(DiffSheet, { kept, onClose: ignore }) },
  { name: 'delete', element: () => createElement(DeleteRow, { keeping: false, error: null, onUndo: ignore, onKeep: ignore }) },
  { name: 'adjust actions', element: () => createElement(AdjustActions, { keeping: false, onReset: ignore, onDiscard: ignore, onKeep: ignore }) },
  {
    name: 'resize handles',
    element: () => createElement(ResizeHandles, { frame, pans: [{ dir: 'se' as const, panHandlers: {}, onStep: ignore }] }),
  },
  {
    name: 'selection tag',
    element: () =>
      createElement(SwipeOverlay, {
        selection: { meta, frame, fiber: null } as never,
        frame,
        onDelete: ignore,
        missed: false,
        showHighlight: true,
        onTouchPoint: ignore,
      }),
  },
  { name: 'reference inputs', element: () => createElement(ReferenceInputs, referenceInputs) },
  {
    name: 'Mobbin results',
    element: () =>
      createElement(MobbinSearch, search(['1', '2'].map((id) => ({ id, appName: 'Shop', mobbinUrl: `https://mobbin.com/${id}` })))),
    prepare: runSearch,
  },
  {
    name: 'Open UI results',
    element: () => createElement(OpenUiSearch, search([{ id: '1', title: 'Card', app: 'Shop', tags: [] }])),
    prepare: runSearch,
  },
  {
    name: 'Reusables results',
    element: () => createElement(ReusablesSearch, search([{ name: 'card', title: 'Card', description: '', kind: 'component' }])),
    prepare: runSearch,
  },
  {
    name: 'Luce results',
    element: () => createElement(LuceSearch, search([{ slug: 'card', name: 'Card', description: '', packageName: 'luce' }])),
    prepare: runSearch,
  },
  ...[null, { route: 'promo', layoutMeta: null, result: { file: 'app/promo.tsx', diff: '' } }].map((screen) => ({
    name: screen ? 'kept screen' : 'New screen form',
    element: () =>
      createElement(ScreenPanel, { ...server, layoutMeta: null, kept: screen as never, onDismiss: ignore, pickImage: async () => null }),
  })),
  {
    name: 'New screen form with a chosen snippet',
    element: () => createElement(ScreenPanel, { ...server, layoutMeta: null, kept: null, onDismiss: ignore }),
    prepare: chooseOpenUi('screen-openui-toggle'),
  },
  {
    name: 'Theme panel',
    element: () =>
      createElement(AppPanel, {
        ...server,
        kind: 'Theme',
        files: { theme: null, layout: null } as never,
        layoutMeta: null,
        prepareVersion: async () => null,
        onDismiss: ignore,
      }),
  },
  { name: 'bubble', element: () => createElement(MenuBubble, { hasSelection: false, onToggleOff: ignore }) },
  {
    name: 'edge tab',
    element: () => createElement(MenuBubble, { hasSelection: false, onToggleOff: ignore }),
    prepare: async () => dispatchMenu({ type: 'hide', side: 'right', bubbleY: 100, from: 'bubble' }),
  },
];

const realFetch = globalThis.fetch;

beforeAll(() => {
  registerComponent(meta, () => null);
  globalThis.fetch = (async () =>
    Response.json({ ready: true, warm: 4, total: 4, entries: [OPENUI_ENTRY] })) as unknown as typeof fetch;
});

afterAll(() => {
  globalThis.fetch = realFetch;
});

async function controlsOf({ element, prepare }: Case): Promise<Host[]> {
  const surface = open(element());
  try {
    surface.hosts();
    await prepare?.(surface);
    await settle();
    return surface.hosts().filter(isInteractive);
  } finally {
    surface.close();
    resetMenuState();
  }
}

const idOf = ({ props }: Host) => String(props.testID ?? props.accessibilityLabel);

const TEXT_SCALES = [1, 2, 3.1, 3.571];
// The least a line of the system font takes, over its font size.
const LINE_HEIGHT = 1.17;

// The nearest box that text can move or shrink in: a scroller, or a box drawn at another size.
const isFreeBox = ({ type, props }: Host) => type === 'ScrollView' || flatStyle(props.style).transform !== undefined;

function lineHeightOf(text: Host, fontScale: number): number {
  const { fontSize = 14, lineHeight } = flatStyle(text.props.style) as { fontSize?: number; lineHeight?: number };
  const largest = (text.props.maxFontSizeMultiplier as number | undefined) ?? Infinity;
  const scale = text.props.allowFontScaling === false ? 1 : Math.min(fontScale, largest);
  return (lineHeight ?? fontSize * LINE_HEIGHT) * scale;
}

// Text with less than a line of room, in itself or in a box around it with a fixed height.
function clippedTexts(hosts: Host[], fontScale: number): string[] {
  return hosts
    .filter(({ type }) => type === 'Text')
    .filter((text) => {
      const boxes = [...text.parents.slice(text.parents.map(isFreeBox).lastIndexOf(true) + 1), text];
      const heights = boxes.map(({ props }) => flatStyle(props.style).height);
      return heights.some((height) => typeof height === 'number' && height < lineHeightOf(text, fontScale));
    })
    .map(({ props }) => String(props.testID ?? props.children));
}

describe('overlay controls', () => {
  it.each(CASES)('gives every control a 44 point touch target: $name', async (surface) => {
    const controls = await controlsOf(surface);
    expect(controls.length).toBeGreaterThan(0);
    expect(controls.filter(tooSmall).map((host) => ({ id: idOf(host), ...targetSize(host.props) }))).toEqual([]);
  });

  it.each(CASES)('lets a screen reader reach and move every adjustable control: $name', async (surface) => {
    const adjustable = (await controlsOf(surface)).filter(({ props }) => props.accessibilityRole === 'adjustable');
    const missing = adjustable.filter(({ props }) => {
      const names = ((props.accessibilityActions ?? []) as { name: string }[]).map(({ name }) => name);
      const steps = names.includes('increment') && names.includes('decrement');
      return !(props.accessible && props.accessibilityLabel && props.onAccessibilityAction && steps);
    });
    expect(missing.map(idOf)).toEqual([]);
  });

  it.each(CASES)('gives every control a role and a name of its own: $name', async (surface) => {
    const controls = await controlsOf(surface);
    const names = controls.map(({ props }) => props.accessibilityLabel);
    const unnamed = controls.filter(
      ({ type, props }) => !props.accessibilityLabel || (type === 'Pressable' && !props.accessibilityRole),
    );
    expect(unnamed.map(idOf)).toEqual([]);
    expect(names.filter((name, index) => names.indexOf(name) !== index)).toEqual([]);
  });

  it.each([
    { surface: 'bubble', id: 'swipe-bubble', name: 'Turn off Swipe' },
    { surface: 'More', id: 'swipe-toggle', name: 'Turn off Swipe' },
    { surface: 'selection tag', id: 'tag-delete', name: 'Delete Card' },
    { surface: 'delete', id: 'delete-undo', name: 'Undo delete' },
    { surface: 'delete', id: 'delete-keep', name: 'Keep delete' },
  ])('says what $id does', async ({ surface, id, name }) => {
    const controls = await controlsOf(CASES.find((item) => item.name === surface) as Case);
    expect(controls.find((host) => idOf(host) === id)?.props.accessibilityLabel).toBe(name);
  });

  it.each([
    { id: 'swipe-bubble', prepare: () => dispatchMenu({ type: 'collapse', side: 'right', bubbleY: 100 }) },
    { id: 'swipe-edge-tab', prepare: () => dispatchMenu({ type: 'hide', side: 'right', bubbleY: 100, from: 'pill' }) },
  ])('opens the menu from $id with a TalkBack double tap', ({ id, prepare }) => {
    prepare();
    const surface = open(createElement(MenuBubble, { hasSelection: true, onToggleOff: ignore }));
    const control = byTestID(surface, id);
    surface.close();
    expect((control.accessibilityActions as { name: string }[]).map(({ name }) => name)).toEqual(['activate']);
    (control.onAccessibilityAction as (event: unknown) => void)({ nativeEvent: { actionName: 'activate' } });
    const menu = getMenuState();
    resetMenuState();
    expect(menu.mode).toBe('pill');
  });

  it('says who wrote each chat message', () => {
    const surface = open(
      createElement(ChatLog, {
        messages: [
          { id: 1, role: 'user', text: 'make it bold' },
          { id: 2, role: 'assistant', text: 'Bolder title' },
        ],
      }),
    );
    const spoken = surface.hosts().filter(({ type }) => type === 'Text').map(({ props }) => props.accessibilityLabel);
    surface.close();
    expect(spoken).toEqual(['You: make it bold', 'Swipe: Bolder title']);
  });

  it.each(CASES)('$name has readable placeholders', async (item) => {
    const inputs = (await controlsOf(item)).filter(({ type }) => type === 'TextInput');
    const faint = inputs.filter(({ props }) => {
      const background = flatStyle(props.style).backgroundColor ?? COMPOSER_BACKGROUND;
      return contrast(String(props.placeholderTextColor), String(background)) < MIN_TEXT_CONTRAST;
    });
    expect(faint.map((host) => `${idOf(host)} ${host.props.placeholderTextColor}`)).toEqual([]);
  });

  it('shows the grab bar clearly on the pill', () => {
    const surface = open((CASES.find(({ name }) => name === 'pill') as Case).element());
    const handle = byTestID(surface, 'pill-handle').children as ReactElement<Props>;
    surface.close();
    expect(contrast(String(flatStyle(handle.props.style).backgroundColor), PANEL)).toBeGreaterThanOrEqual(MIN_ICON_CONTRAST);
  });

  const modalsOf = async ({ element, prepare }: Case) => {
    const surface = open(element());
    surface.hosts();
    await prepare?.(surface);
    await settle();
    const modals = surface.hosts().filter(({ props }) => props.accessibilityViewIsModal === true);
    surface.close();
    return modals.map(({ props }) => props.testID);
  };
  it.each([
    { name: 'diff', modal: ['swipe-diff'] },
    { name: 'New screen form', modal: ['screen-panel'] },
    { name: 'kept screen', modal: [] },
    { name: 'kept card', modal: [] },
    { name: 'Theme panel', modal: [] },
  ])('keeps a screen reader inside $name: $modal', async ({ name, modal }) => {
    expect(await modalsOf(CASES.find((item) => item.name === name) as Case)).toEqual([...modal]);
  });

  it('keeps a screen reader inside the diff of a kept screen', async () => {
    const screen = CASES.find(({ name }) => name === 'kept screen') as Case;
    expect(await modalsOf({ ...screen, prepare: (surface) => press(surface, 'screen-view-diff') })).toEqual(['screen-panel']);
  });

  it('hides the selection behind an open sheet from TalkBack', () => {
    const tag = CASES.find(({ name }) => name === 'selection tag') as Case;
    const reach = () => {
      const surface = open(tag.element());
      const overlay = byTestID(surface, 'swipe-overlay');
      surface.close();
      return overlay.importantForAccessibility;
    };
    expect(reach()).toBe('auto');
    const sheet = open(createElement(DiffSheet, { kept, onClose: ignore }));
    sheet.hosts();
    const behind = reach();
    sheet.close();
    expect(behind).toBe('no-hide-descendants');
  });

  it('keeps the offscreen check of a version away from screen readers', () => {
    const probe = VersionProbe({ impl: () => null, props: {}, onResult: ignore });
    expect(probe.props).toMatchObject({
      accessibilityElementsHidden: true,
      importantForAccessibility: 'no-hide-descendants',
    });
  });

  const never = () => new Promise<never>(() => {});
  const idleSearch = { onSearch: never, onChoose: never };
  it.each([
    { id: 'tool-ask', state: { expanded: true }, element: () => createElement(PillToolbar, { activeTool: 'Ask', onPress: ignore }) },
    { id: 'tool-style', state: { expanded: false }, element: () => createElement(PillToolbar, { activeTool: 'Ask', onPress: ignore }) },
    { id: 'redesign-send', state: { busy: true }, element: () => createElement(AskInputBox, { ...inputBox, inputMode: 'Keyboard', busy: true, sendDisabled: true }) },
    { id: 'link-send', state: { busy: true }, element: () => createElement(AskInputBox, { ...inputBox, inputMode: 'Link', linking: true, linkSendDisabled: true }) },
    { id: 'redesign-send', state: { busy: false }, element: () => createElement(AskInputBox, { ...inputBox, inputMode: 'Keyboard' }) },
    { id: 'voice-button', state: { busy: true }, element: () => createElement(InputModeExtra, { ...inputExtra, inputMode: 'Microphone', transcribing: true }) },
    { id: 'swipe-keep', state: { busy: true }, element: () => createElement(VersionStrip, { ...strip, keeping: true }) },
    { id: 'swipe-prev', state: { disabled: true }, element: () => createElement(VersionStrip, { ...strip, canSwipe: false }) },
    { id: 'swipe-next', state: { disabled: false }, element: () => createElement(VersionStrip, strip) },
    { id: 'delete-keep', state: { busy: true }, element: () => createElement(DeleteRow, { keeping: true, error: null, onUndo: ignore, onKeep: ignore }) },
    { id: 'adjust-keep', state: { busy: true }, element: () => createElement(AdjustActions, { keeping: true, onReset: ignore, onDiscard: ignore, onKeep: ignore }) },
    { id: 'insert-placement-end', state: { checked: true }, element: () => createElement(InsertPanel, { ...scope, onDismiss: ignore }) },
    { id: 'insert-placement-start', state: { checked: false }, element: () => createElement(InsertPanel, { ...scope, onDismiss: ignore }) },
  ])('tells a screen reader the state of $id: $state', ({ id, state, element }) => {
    const surface = open(element());
    const control = byTestID(surface, id);
    surface.close();
    expect(control.accessibilityState).toMatchObject(state);
  });

  it.each([
    { id: 'mobbin-search', element: () => createElement(MobbinSearch, idleSearch) },
    { id: 'openui-search', element: () => createElement(OpenUiSearch, idleSearch) },
    { id: 'luce-search', element: () => createElement(LuceSearch, idleSearch) },
    { id: 'reusables-search', element: () => createElement(ReusablesSearch, idleSearch) },
  ])('says $id is busy until the results are back', async ({ id, element }) => {
    const surface = open(element());
    surface.hosts();
    await runSearch(surface);
    const control = byTestID(surface, id);
    surface.close();
    expect(control.accessibilityState).toMatchObject({ busy: true });
  });

  const VERSION = { index: 0, code: 'exports.default = () => null;', source: '', signature: '', name: 'Card', direction: 'Bold' };
  const typed = (surface: Surface, testID: string, text: string) =>
    (byTestID(surface, testID).onChangeText as (value: string) => void)(text);
  const PANELS = [
    {
      id: 'insert-keep',
      element: () => createElement(InsertPanel, { ...scope, prepareVersion: async () => () => null, onDismiss: ignore }),
      ask: async (surface: Surface) => {
        typed(surface, 'insert-description', 'a banner');
        typed(surface, 'insert-name', 'PromoBanner');
        await settle();
        await press(surface, 'insert-send');
      },
    },
    {
      id: 'screen-keep',
      element: () => createElement(ScreenPanel, { ...server, layoutMeta: null, kept: null, onDismiss: ignore }),
      ask: async (surface: Surface) => {
        typed(surface, 'screen-prompt', 'a promo screen');
        await settle();
        await press(surface, 'screen-send');
      },
    },
    {
      id: 'swipe-keep',
      element: () => createElement(AppPanel, { ...server, kind: 'Theme', files: { theme: { relativeFile: 'theme.ts' }, layout: null } as never, layoutMeta: null, prepareVersion: async () => null, onDismiss: ignore }),
      ask: settle,
    },
  ];
  type Panel = (typeof PANELS)[number];
  // Sends a request in a panel and looks at it while the versions show.
  const withVersions = async <T>({ element, ask }: Panel, look: (surface: Surface) => Promise<T>): Promise<T> => {
    const answerAll = globalThis.fetch;
    globalThis.fetch = (async (input: string | URL | Request) => {
      const { pathname } = new URL(String(input));
      if (pathname.endsWith('/keep')) return never();
      if (pathname.startsWith('/jobs/')) return Response.json({ versions: [VERSION], dropped: 0, done: true });
      return Response.json({ jobId: 'job-1', ready: true, warm: 4, total: 4 });
    }) as unknown as typeof fetch;
    const surface = open(element());
    surface.hosts();
    await ask(surface);
    await settle();
    surface.hosts();
    const seen = await look(surface);
    surface.close();
    globalThis.fetch = answerAll;
    return seen;
  };
  const keepIn = (panel: Panel) =>
    withVersions(panel, async (surface) => {
      await press(surface, panel.id);
      return byTestID(surface, panel.id);
    });

  it.each(PANELS)('says $id is busy while the file is written', async (panel) => {
    expect((await keepIn(panel)).accessibilityState).toMatchObject({ busy: true });
  });

  it.each(PANELS)('speaks the progress of a request up to $id', async (panel) => {
    announcements.length = 0;
    await keepIn(panel);
    const what = panel.id === 'screen-keep' ? 'screens' : 'versions';
    expect(announcements).toEqual([`Making four ${what}…`, 'Version 1 of 1, Bold', '1 version ready', 'Saving…']);
  });

  it.each([
    {
      says: ['The Swipe server is warming up'],
      element: () => createElement(AskStatusLines, { ...status, pool: { ready: false, warm: 1, total: 4, mobbin: false }, preview: initialState }),
    },
    { says: ['Server offline'], element: () => createElement(AskStatusLines, { ...status, unreachable: 'Server offline', preview: initialState }) },
    { says: ['Discarded'], element: () => createElement(AskStatusLines, { ...status, notice: 'Discarded', preview: initialState }) },
    { says: ['Transcribing…'], element: () => createElement(AskStatusNotice, { notice: { kind: 'voice', text: 'Transcribing…' } }) },
    { says: ['No styles found'], element: () => createElement(StyleToolContent, { ...styleTool, error: 'No styles found' }) },
    { says: ['Preview off'], element: () => createElement(StyleToolContent, { ...styleTool, notice: 'Preview off' }) },
    {
      says: ['Delete pending. Keep it or undo it.', 'File changed'],
      element: () => createElement(DeleteRow, { keeping: false, error: 'File changed', onUndo: ignore, onKeep: ignore }),
    },
  ])('speaks status text that appears in the pill: $says', ({ says, element }) => {
    announcements.length = 0;
    const surface = open(element());
    surface.hosts();
    surface.close();
    expect(announcements).toEqual([...says]);
  });

  it('speaks what a kept screen wrote', async () => {
    announcements.length = 0;
    const screen = CASES.find(({ name }) => name === 'kept screen') as Case;
    await controlsOf(screen);
    expect(announcements).toEqual(['Kept app/promo.tsx']);
  });

  it.each([
    { search: 'Mobbin results', says: '2 results' },
    { search: 'Open UI results', says: '1 result' },
    { search: 'Reusables results', says: '1 result' },
    { search: 'Luce results', says: '1 result' },
  ])('speaks how many came back: $search', async ({ search: name, says }) => {
    announcements.length = 0;
    await controlsOf(CASES.find((item) => item.name === name) as Case);
    expect(announcements).toEqual([says]);
  });

  it('says the link button is busy while the screenshot loads', async () => {
    const answerAll = globalThis.fetch;
    globalThis.fetch = never as unknown as typeof fetch;
    const surface = open(createElement(ReferenceInputs, referenceInputs));
    typed(surface, 'insert-url-input', 'https://example.com');
    await settle();
    await press(surface, 'insert-url-send');
    const states = ['insert-url-send', 'insert-url', 'insert-image'].map((id) => byTestID(surface, id).accessibilityState);
    surface.close();
    globalThis.fetch = answerAll;
    expect(states).toMatchObject([{ busy: true }, { busy: true }, { busy: false }]);
  });

  it('offers the shadow as a switch', async () => {
    const styled = { ...model, shadow: { styleName: 'card', value: true } } as unknown as AdjustModel;
    const surface = open(createElement(StyleControls, { model: styled, values: initialAdjustValues(), onChange: ignore, disabled: false }));
    surface.hosts();
    await press(surface, 'style-prop-shadow');
    const control = byTestID(surface, 'style-shadow-toggle');
    surface.close();
    expect(control).toMatchObject({ accessibilityRole: 'switch', accessibilityState: { checked: true } });
  });

  // A ScrollView cuts off touches outside itself, so the space a hit slop needs must be inside it.
  it.each([
    { scroller: 'request-chips', chip: 'request-chip-0', element: () => createElement(RequestChips, { suggestions: ['Bolder title'], onChoose: ignore }) },
    { scroller: 'token-swatches', chip: 'token-swatch-0', element: () => createElement(StyleControls, { model, values: initialAdjustValues(), onChange: ignore, disabled: false }) },
  ])('leaves room for the whole touch target inside $scroller', ({ scroller, chip, element }) => {
    const surface = open(element());
    const { height } = targetSize({ style: byTestID(surface, chip).style });
    const padding = flatStyle(byTestID(surface, scroller).contentContainerStyle).paddingVertical as number;
    surface.close();
    expect(height + 2 * padding).toBeGreaterThanOrEqual(MIN_TARGET);
  });

  it('notices a control that is too small', () => {
    const control = (props: Props): Host => ({ type: 'Pressable', props, parents: [] });
    expect(tooSmall(control({ style: [{ width: 28 }, { height: 28 }], hitSlop: 7 }))).toBe(true);
    expect(tooSmall(control({ style: { width: 28, height: 28 }, hitSlop: 8 }))).toBe(false);
  });

  describe('at large text sizes', () => {
    afterEach(() => setWindow());

    const atEachScale = <T>(items: T[]) => items.flatMap((item) => TEXT_SCALES.map((fontScale) => ({ ...item, fontScale })));

    it.each(atEachScale(CASES))(
      'cuts off no text at $fontScale: $name',
      async ({ element, prepare, fontScale }) => {
        setWindow({ fontScale });
        const surface = open(element());
        surface.hosts();
        await prepare?.(surface);
        await settle();
        const clipped = clippedTexts(surface.hosts(), fontScale);
        surface.close();
        resetMenuState();
        expect(clipped).toEqual([]);
      },
    );

    const PICTURES = ['‹', '›', '×', 'A'];
    const drawnText = (hosts: Host[]) =>
      hosts.filter(({ type, props }) => type === 'Text' && PICTURES.includes(props.children as string));

    it.each([
      { name: 'Style text', count: 1 },
      { name: 'Theme panel', count: 2 },
      { name: 'Add component form with a chosen snippet', count: 1 },
      { name: 'New screen form with a chosen snippet', count: 1 },
    ])('keeps pictures drawn as text at their own size: $name', async ({ name, count }) => {
      const { element, prepare } = CASES.find((item) => item.name === name) as Case;
      const surface = open(element());
      surface.hosts();
      await prepare?.(surface);
      const drawn = drawnText(surface.hosts());
      surface.close();
      expect(drawn.map(({ props }) => props.allowFontScaling)).toEqual(Array(count).fill(false));
    });

    it.each(PANELS)('keeps the arrows beside the versions of $id at their own size', async (panel) => {
      const drawn = await withVersions(panel, async (surface) => drawnText(surface.hosts()));
      expect(drawn.map(({ props }) => props.allowFontScaling)).toEqual([false, false]);
    });

    it.each(atEachScale(PANELS))('cuts off no text beside the versions of $id at $fontScale', async (panel) => {
      setWindow({ fontScale: panel.fontScale });
      const clipped = await withVersions(panel, async (surface) => clippedTexts(surface.hosts(), panel.fontScale));
      expect(clipped).toEqual([]);
    });

    it.each(
      ['insert', 'screen'].flatMap((prefix) => [
        { prefix, fontScale: 1, lines: 1, wraps: false },
        { prefix, fontScale: 1.353, lines: 2, wraps: false },
        { prefix, fontScale: 3.1, lines: 4, wraps: true },
      ]),
    )('gives the $prefix version buttons and name the room they need at $fontScale', async (input) => {
      const { prefix, fontScale, lines, wraps } = input;
      setWindow({ fontScale });
      const panel = PANELS.find(({ id }) => id === `${prefix}-keep`) as Panel;
      await withVersions(panel, async (surface) => {
        expect(byTestID(surface, `${prefix}-label`).numberOfLines).toBe(lines);
        const button = surface.hosts().find(({ props }) => props.testID === `${prefix}-discard`) as Host;
        expect(flatStyle(button.props.style)).toMatchObject({ minHeight: 44, flex: wraps ? 0 : 1 });
        expect(flatStyle(button.parents.at(-1)?.props.style).flexWrap).toBe(wraps ? 'wrap' : undefined);
      });
    });

    it.each<{ name: string; ids: string[] }>([
      { name: 'Scope, whole app false', ids: ['scope-add-component'] },
      { name: 'Scope, whole app true', ids: ['app-action-theme', 'app-action-navigation', 'app-action-screen'] },
    ])('moves controls that no longer fit beside each other to another line: $name', ({ name, ids }) => {
      setWindow({ fontScale: 3.1 });
      const surface = open((CASES.find((item) => item.name === name) as Case).element());
      const controls = surface.hosts().filter((host) => ids.includes(idOf(host)));
      surface.close();
      expect(controls.map(idOf)).toEqual(ids);
      for (const control of controls) {
        expect(flatStyle(control.parents.at(-1)?.props.style).flexWrap).toBe('wrap');
        expect(targetSize(control.props).width ?? MIN_TARGET).toBeGreaterThanOrEqual(MIN_TARGET);
      }
      const icons = controls.filter(({ props }) => String(props.testID).match(/theme|navigation/));
      expect(icons.map(({ props }) => flatStyle(props.style).minWidth)).toEqual(icons.map(() => MIN_TARGET));
    });

    const widthsOf = async (name: string, ids: string[], fontScale: number) => {
      const { element, prepare } = CASES.find((item) => item.name === name) as Case;
      setWindow({ fontScale });
      const surface = open(element());
      surface.hosts();
      await prepare?.(surface);
      const styles = ids.map((id) => flatStyle(byTestID(surface, id).style));
      surface.close();
      return styles.map(({ width, maxWidth }) => width ?? maxWidth);
    };

    it.each([
      { name: 'Style radius', id: 'adjust-value-radius', normal: 32, large: 99 },
      { name: 'Style border', id: 'adjust-value-border-width', normal: 32, large: 99 },
      { name: 'Style fill', id: 'token-swatch-name-0', normal: 96, large: 298 },
    ])('widens $id with its text', async ({ name, id, normal, large }) => {
      expect(await widthsOf(name, [id], 1)).toEqual([normal]);
      expect(await widthsOf(name, [id], 3.1)).toEqual([large]);
    });

    it.each([
      { fontScale: 1, height: 40, maxWidth: 190, left: 169 },
      { fontScale: 2, height: 40, maxWidth: 351, left: 12 },
      { fontScale: 3.1, height: 53, maxWidth: 351, left: 12 },
    ])('fits the selection tag to its name and the screen at $fontScale', ({ fontScale, height, maxWidth, left }) => {
      setWindow({ width: 375, fontScale });
      const wide = { left: 16, top: 200, width: 343, height: 80 };
      const surface = open(
        createElement(SwipeOverlay, {
          selection: { meta, frame: wide, fiber: null } as never,
          frame: wide,
          onDelete: ignore,
          missed: false,
          showHighlight: true,
          onTouchPoint: ignore,
        }),
      );
      const [tag, name] = ['swipe-label', 'swipe-label-name'].map((id) => flatStyle(byTestID(surface, id).style));
      surface.close();
      expect(tag).toMatchObject({ height, maxWidth, left, top: wide.top - height / 2 });
      expect(name.flexShrink).toBe(1);
    });

    it.each(
      [
        { name: 'image use', id: 'image-mode-reference' },
        { name: 'Mobbin results', id: 'mobbin-platform-ios' },
        { name: 'Reusables results', id: 'reusables-kind-component' },
      ].flatMap((item) => [
        { ...item, fontScale: 1.353, wraps: false },
        { ...item, fontScale: 2, wraps: true },
      ]),
    )('gives $id a line of its own when its label needs one, at $fontScale', async ({ name, id, fontScale, wraps }) => {
      const { element, prepare } = CASES.find((item) => item.name === name) as Case;
      setWindow({ fontScale });
      const surface = open(element());
      surface.hosts();
      await prepare?.(surface);
      const choice = surface.hosts().find(({ props }) => props.testID === id) as Host;
      surface.close();
      expect(flatStyle(choice.parents.at(-1)?.props.style).flexWrap).toBe(wraps ? 'wrap' : undefined);
      expect(flatStyle(choice.props.style).flex).toBe(wraps ? 0 : 1);
    });

    it.each([
      { fontScale: 1, wraps: false, percent: 36 },
      { fontScale: 2, wraps: true, percent: 72 },
      { fontScale: 3.1, wraps: true, percent: 112 },
    ])('keeps a slider wide enough to drag beside the overlay buttons at $fontScale', ({ fontScale, wraps, percent }) => {
      setWindow({ fontScale });
      const surface = open((CASES.find(({ name }) => name === 'attached image, focus false') as Case).element());
      const hosts = surface.hosts();
      surface.close();
      const slider = hosts.find(({ props }) => props.testID === 'overlay-slider') as Host;
      const [row, holder] = slider.parents.slice(-2).map(({ props }) => flatStyle(props.style));
      expect(row.flexWrap).toBe(wraps ? 'wrap' : undefined);
      expect(holder.minWidth).toBe(wraps ? 120 : undefined);
      const label = hosts.find(({ props }) => props.testID === 'overlay-opacity') as Host;
      expect(flatStyle(label.props.style).width).toBe(percent);
    });

    it.each([
      { fontScale: 1, height: 64 },
      { fontScale: 1.353, height: 87 },
      { fontScale: 2, height: 128 },
      { fontScale: 3.1, height: 128 },
    ])('shows whole messages in the chat log at $fontScale', ({ fontScale, height }) => {
      setWindow({ fontScale });
      const surface = open(createElement(ChatLog, { messages: [{ id: 'm1', role: 'user', text: 'Bolder' }] as never }));
      expect(flatStyle(byTestID(surface, 'chat-log').style).maxHeight).toBe(height);
      surface.close();
    });

    it.each([
      { fontScale: 1, one: 1, two: 2 },
      { fontScale: 2, one: 2, two: 4 },
      { fontScale: 3.1, one: 4, two: 7 },
    ])('lets short sentences wrap instead of losing their end at $fontScale', ({ fontScale, one, two }) => {
      setWindow({ fontScale });
      const linesOf = (element: ReactElement, text: string) => {
        const surface = open(element);
        const host = surface.hosts().find(({ type, props }) => type === 'Text' && [props.children].flat().join('').includes(text));
        surface.close();
        return host?.props.numberOfLines;
      };
      const ready = { ...initialState, status: 'ready' as const };
      const result = {
        ...kept,
        tokenUsage: { fromTheme: 2, total: 3 },
        pullRequest: { ok: true, number: 12 },
      } as never;
      const card = createElement(KeptCard, { kept: result, bottom: 24, onViewDiff: ignore, onDone: ignore });
      const voice = createElement(InputModeExtra, { ...inputExtra, inputMode: 'Microphone', voiceAvailable: false });
      expect(linesOf(createElement(AskStatusLines, { ...status, preview: ready }), 'No usable versions')).toBe(one);
      expect(linesOf(voice, 'Voice unavailable')).toBe(one);
      expect(linesOf(card, 'Kept src/Card.tsx')).toBe(one);
      expect(linesOf(card, 'values from your theme')).toBe(one);
      expect(linesOf(card, 'pull request #12')).toBe(two);
    });

    it('keeps the kept card on a small phone, with its details scrolling under the buttons', () => {
      setWindow({ height: 667, fontScale: 3.1 });
      const result = { ...kept, pullRequest: { ok: false, error: 'The branch has no pull request.' } } as never;
      const surface = open(createElement(KeptCard, { kept: result, bottom: 80, onViewDiff: ignore, onDone: ignore }));
      const hosts = surface.hosts();
      surface.close();
      const [card, details] = ['swipe-kept', 'kept-details'].map(
        (id) => hosts.find(({ props }) => props.testID === id) as Host,
      );
      expect(flatStyle(card.props.style).maxHeight).toBe(667 - 52 - 80);
      expect(details.type).toBe('ScrollView');
      expect(flatStyle(details.props.style).flexGrow).toBe(0);
      const insideDetails = (id: string) =>
        hosts.find(({ props }) => props.testID === id)?.parents.some(({ props }) => props.testID === 'kept-details');
      expect(insideDetails('kept-pull-request')).toBe(true);
      expect(insideDetails('swipe-done')).toBe(false);
    });

    it('scrolls a long error above the version buttons of a new screen', async () => {
      setWindow({ height: 667, fontScale: 3.1 });
      const panel = PANELS.find(({ id }) => id === 'screen-keep') as Panel;
      await withVersions(panel, async (surface) => {
        const buttons = surface.hosts().find(({ props }) => props.testID === 'screen-strip') as Host;
        expect(flatStyle(buttons.parents.at(-1)?.props.style).maxHeight).toBe(bottomPanelMaxHeight(667, 52));
        await press(surface, 'screen-keep');
        const message = surface.hosts().find(({ props }) => props.testID === 'screen-status') as Host;
        const card = message.parents.at(-1) as Host;
        expect(card.type).toBe('ScrollView');
        expect(flatStyle(card.props.style).flexGrow).toBe(0);
      });
    });

    it.each(TEXT_SCALES)('grows the version strip with its text at %p', (fontScale) => {
      setWindow({ fontScale });
      const surface = open(createElement(VersionStrip, strip));
      const box = byTestID(surface, 'swipe-strip');
      const [label, time] = ['swipe-label', 'swipe-first-ready'].map((id) => byTestID(surface, id));
      surface.close();
      const nav = (box.children as ReactElement<Props>[])[0].props;
      expect(flatStyle(box.style)).toMatchObject({ minHeight: stripHeight(fontScale) });
      expect(flatStyle(nav.style)).toMatchObject({ minHeight: stripNavHeight(fontScale) });
      expect([box, nav, label, time].map(({ style }) => flatStyle(style).height)).toEqual(Array(4).fill(undefined));
      expect(label).toMatchObject({ numberOfLines: stripLabelLines(fontScale), maxFontSizeMultiplier: STRIP_MAX_TEXT_SCALE });
      expect(time).toMatchObject({ numberOfLines: 1, maxFontSizeMultiplier: STRIP_MAX_TEXT_SCALE });
    });

    it('notices text that does not fit its box', () => {
      const box: Host = { type: 'View', props: { style: { height: 44 } }, parents: [] };
      const text = (props: Props): Host => ({ type: 'Text', props: { children: 'Keep', style: { fontSize: 14 }, ...props }, parents: [box] });
      expect(clippedTexts([text({})], 2)).toEqual([]);
      expect(clippedTexts([text({})], 3.1)).toEqual(['Keep']);
      expect(clippedTexts([text({ maxFontSizeMultiplier: 2 }), text({ allowFontScaling: false })], 3.1)).toEqual([]);
    });
  });
});

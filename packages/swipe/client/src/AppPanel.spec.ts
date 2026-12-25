import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { announcements, pressBack, reactNativeStub, setWindow } from '../../testing/reactNativeStub';
import { findElement, renderHook } from '../../testing/renderHook';
import { bottomPanelMaxHeight } from './redesignPanelLayout';

mock.module('react-native', () => reactNativeStub);
const { AppPanel } = await import('./AppPanel');

const theme = (index: number, code: string) => ({
  index,
  code,
  source: '',
  signature: '',
  name: 'theme',
  direction: `Theme ${index}`,
});

const realFetch = globalThis.fetch;
let versions: ReturnType<typeof theme>[] = [];
let closePanel = () => {};

beforeEach(() => {
  globalThis.fetch = (async (input: string | URL | Request) =>
    new URL(String(input)).pathname === '/app/theme'
      ? Response.json({ jobId: 'job-1' })
      : new URL(String(input)).pathname.endsWith('/keep')
        ? Response.json({ file: 'src/theme.ts', diff: '' })
        : Response.json({ versions, dropped: 0, done: true })) as typeof fetch;
});

afterEach(() => {
  closePanel();
  setWindow();
  globalThis.fetch = realFetch;
});

async function openThemePanel(applied: unknown[], onDismiss: () => void = () => {}) {
  const props: Parameters<typeof AppPanel>[0] = {
    kind: 'Theme',
    files: { theme: { relativeFile: 'src/theme.ts' } } as Parameters<typeof AppPanel>[0]['files'],
    serverUrl: 'http://127.0.0.1:9',
    metroOrigin: null,
    layoutMeta: null,
    prepareVersion: async () => null,
    applyTheme: (exports) => applied.push(exports),
    onDismiss,
  };
  const panel = renderHook(() => AppPanel(props));
  closePanel = panel.unmount;
  await new Promise((resolve) => setTimeout(resolve, 5));
  return (testID: string) => findElement(panel.current, (props) => props.testID === testID);
}

describe('AppPanel diff', () => {
  it('keeps a screen reader inside the diff while it is open', async () => {
    versions = [theme(0, 'exports.colors = { brand: "red" };')];
    const find = await openThemePanel([]);
    const press = async (testID: string) => {
      (find(testID)?.onPress as () => void)();
      await new Promise((resolve) => setTimeout(resolve, 5));
    };
    await press('swipe-keep');
    expect(find('app-panel')?.accessibilityViewIsModal).toBe(false);
    await press('view-diff');
    expect(find('app-panel')?.accessibilityViewIsModal).toBe(true);
    await press('diff-close');
    expect(find('app-panel')?.accessibilityViewIsModal).toBe(false);
  });
});

describe('AppPanel theme versions', () => {
  it('drops a theme that fails to load and offers the ones that work', async () => {
    versions = [theme(0, 'exports.colors = { brand: "red" };'), theme(1, 'throw new Error("bad theme");')];
    const applied: unknown[] = [];
    const find = await openThemePanel(applied);
    expect(find('swipe-label')?.children).toBe('1 of 1 · Theme 0');
    expect(find('app-error')?.children).toBe('One theme failed to load and was skipped.');
    expect(announcements).toContain('One theme failed to load and was skipped.');
    expect(applied).toEqual([{ colors: { brand: 'red' } }]);
  });

  it('offers nothing to keep when every theme fails to load', async () => {
    versions = [theme(0, 'throw new Error("bad theme");')];
    const find = await openThemePanel([]);
    expect(find('swipe-keep')?.disabled).toBe(true);
  });

  it('puts the theme back and closes with the back button', async () => {
    versions = [theme(0, 'exports.colors = { brand: "red" };')];
    const applied: unknown[] = [];
    const onDismiss = mock(() => {});
    await openThemePanel(applied, onDismiss);
    expect(pressBack()).toBe(true);
    expect(applied.at(-1)).toBeNull();
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

describe('AppPanel at large text sizes', () => {
  const SMALL_PHONE_HEIGHT = 667;
  const TOP_INSET = 52;
  const styleOf = (props: Record<string, unknown> | null) =>
    Object.assign({}, ...[props?.style].flat()) as Record<string, unknown>;

  it('stays on a small screen, with status text that scrolls above the version strip', async () => {
    setWindow({ height: SMALL_PHONE_HEIGHT, fontScale: 3.1 });
    const find = await openThemePanel([]);
    expect(styleOf(find('app-panel')).maxHeight).toBe(bottomPanelMaxHeight(SMALL_PHONE_HEIGHT, TOP_INSET));
    expect(find('app-sheet')?.contentContainerStyle).toMatchObject({ padding: 12 });
    expect(styleOf(find('app-sheet')).flexGrow).toBe(0);
    expect(styleOf(find('swipe-strip'))).toMatchObject({ minHeight: 110 });
  });

  it.each([
    { fontScale: 1, lines: 1 },
    { fontScale: 2, lines: 2 },
    { fontScale: 3.1, lines: 4 },
  ])('lets one-line text wrap at $fontScale', async ({ fontScale, lines }) => {
    setWindow({ fontScale });
    versions = [];
    const find = await openThemePanel([]);
    const status = find('app-status');
    expect(status?.children).toBe('No usable versions came back.');
    expect(status?.numberOfLines).toBe(lines);
    expect(find('swipe-label')?.numberOfLines).toBe(lines);
    const header = (find('app-sheet')?.children as Array<{ props: Record<string, unknown> }>)[0].props;
    expect(styleOf(header).flexWrap).toBe(fontScale > 1 ? 'wrap' : undefined);
  });
});

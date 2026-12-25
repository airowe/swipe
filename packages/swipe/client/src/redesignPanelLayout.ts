import type { IconName } from './Icon';
import type { InputMode } from './inputModes';
import { bottomOffset } from './panelText';
import type { PillTool } from './pillState';
import type { PreviewState, PreviewStatus } from './previewState';
import { isAccessibilityText, textHeight } from './textScale';

export const PILL_BOTTOM = 92;
export const STRIP_PADDING = 8;
export const STRIP_ROW_HEIGHT = 44;
export const STRIP_ROW_GAP = 6;
export const STRIP_LABEL_SIZE = 14;
export const STRIP_TIME_SIZE = 11;
export const STRIP_TEXT_GAP = 1;
// A strip that grew past this would leave a small phone no room for the pill while the keyboard is up.
export const STRIP_MAX_TEXT_SCALE = 2;
export const STRIP_GAP = 6;
export const PILL_PADDING = 8;
export const PILL_GAP = 8;
export const PILL_HANDLE_HEIGHT = 20;
export const PILL_TOOLBAR_HEIGHT = 44;
export const PILL_MIN_CONTENT_HEIGHT = 44;

// Everything in the pill but the open tool's content.
export const PILL_FRAME_HEIGHT = 2 * PILL_PADDING + PILL_HANDLE_HEIGHT + PILL_TOOLBAR_HEIGHT + 2 * PILL_GAP;

export type InputModeButton = { mode: InputMode; icon: IconName; label: string; testID: string };

export const INPUT_MODE_BUTTONS: ReadonlyArray<InputModeButton> = [
  { mode: 'Keyboard', icon: 'keyboard', label: 'Keyboard input', testID: 'mode-keyboard' },
  { mode: 'Microphone', icon: 'mic', label: 'Microphone input', testID: 'mode-microphone' },
  { mode: 'Photo', icon: 'photo', label: 'Photo input', testID: 'mode-photo' },
  { mode: 'Camera', icon: 'camera', label: 'Camera input', testID: 'mode-camera' },
  { mode: 'Link', icon: 'link', label: 'Link input', testID: 'mode-link' },
  { mode: 'Inspiration', icon: 'sparkles', label: 'Mobbin inspiration', testID: 'mode-inspiration' },
  { mode: 'OpenUi', icon: 'openui', label: 'Open UI reference', testID: 'mode-openui' },
];

// Mobbin is opt-in on the server, so its input only shows when the pool reports it.
export function visibleInputModes(mobbinEnabled: boolean): InputModeButton[] {
  return INPUT_MODE_BUTTONS.filter(({ mode }) => mode !== 'Inspiration' || mobbinEnabled);
}

export type PillToolButton = { tool: PillTool; icon: IconName; label: string };

export const PILL_TOOL_BUTTONS: ReadonlyArray<PillToolButton> = [
  { tool: 'Ask', icon: 'ask', label: 'Ask' },
  { tool: 'Style', icon: 'style', label: 'Style' },
  { tool: 'Scope', icon: 'scope', label: 'Scope' },
  { tool: 'More', icon: 'more', label: 'More' },
];

// Room is kept for both lines even when a name needs one, so the strip holds still between versions.
export function stripLabelLines(fontScale: number): number {
  return isAccessibilityText(fontScale) ? 2 : 1;
}

export function stripNavHeight(fontScale: number): number {
  const scale = Math.min(fontScale, STRIP_MAX_TEXT_SCALE);
  const label = textHeight(STRIP_LABEL_SIZE, scale, stripLabelLines(fontScale));
  return Math.max(STRIP_ROW_HEIGHT, label + STRIP_TEXT_GAP + textHeight(STRIP_TIME_SIZE, scale));
}

export function stripHeight(fontScale: number): number {
  return 2 * STRIP_PADDING + stripNavHeight(fontScale) + STRIP_ROW_GAP + STRIP_ROW_HEIGHT;
}

// Distance from the bottom of the window to the bottom-docked pill: above the
// keyboard when it is open, and above the version strip while versions show.
export function pillBottomOffset(keyboardHeight: number, versionsActive: boolean, fontScale: number): number {
  const strip = stripHeight(fontScale) + STRIP_GAP;
  if (keyboardHeight > 0) return keyboardHeight + 8 + (versionsActive ? strip : 0);
  return versionsActive ? bottomOffset(0) + strip : PILL_BOTTOM;
}

export type PillContentInput = {
  windowHeight: number;
  topInset: number;
  keyboardHeight: number;
  versionsActive: boolean;
  fontScale: number;
};

// Tallest the open tool's content may be before it scrolls, so the whole pill
// stays between the status bar and the keyboard, version strip or screen edge.
export function pillContentMaxHeight(input: PillContentInput): number {
  const { windowHeight, topInset, keyboardHeight, versionsActive, fontScale } = input;
  const below = pillBottomOffset(keyboardHeight, versionsActive, fontScale);
  const space = windowHeight - topInset - below - PILL_FRAME_HEIGHT;
  return Math.max(PILL_MIN_CONTENT_HEIGHT, space);
}

// Tallest a panel at the bottom of the screen may be before its text scrolls.
export function bottomPanelMaxHeight(windowHeight: number, topInset: number, bottom: number = bottomOffset(0)): number {
  return windowHeight - topInset - bottom;
}

export const SCREEN_FORM_TOP = 64;
export const SCREEN_FORM_PADDING = 12;
export const SCREEN_FORM_GAP = 8;
export const SCREEN_FORM_HEADER_HEIGHT = 32;
export const SCREEN_FORM_TITLE_SIZE = 14;

// Everything in the New screen form but the part that scrolls. The title beside the buttons may be taller than they are.
export function screenFormFrameHeight(fontScale: number): number {
  const header = Math.max(SCREEN_FORM_HEADER_HEIGHT, textHeight(SCREEN_FORM_TITLE_SIZE, fontScale));
  return 2 * SCREEN_FORM_PADDING + header + SCREEN_FORM_GAP;
}

// Tallest the New screen form's fields may be before they scroll.
export function screenFormMaxHeight(windowHeight: number, keyboardHeight: number, fontScale: number): number {
  const space = windowHeight - SCREEN_FORM_TOP - screenFormFrameHeight(fontScale) - bottomOffset(keyboardHeight);
  return Math.max(PILL_MIN_CONTENT_HEIGHT, space);
}

// Height the panel chrome covers, which the provider uses to keep the selected component in view.
export function chromeCoverHeight(
  visible: boolean,
  pillHeight: number,
  versionsActive: boolean,
  fontScale: number,
): number {
  if (!visible) return 0;
  return pillHeight + (versionsActive ? stripHeight(fontScale) + STRIP_GAP : 0);
}

export function canSwipeVersions(preview: Pick<PreviewState, 'versions' | 'status'>): boolean {
  return (
    preview.versions.length > 1 &&
    (preview.status === 'streaming' || preview.status === 'ready' || preview.status === 'error')
  );
}

export type AskGateInput = {
  status: PreviewStatus;
  warming: boolean;
  linking: boolean;
  recording: boolean;
  transcribing: boolean;
  complaint: string;
  linkInput: string;
  addImageReady: boolean;
  focusChosen: boolean;
};

export type AskGates = {
  inputLocked: boolean;
  sendDisabled: boolean;
  linkSendDisabled: boolean;
};

export function askGates(input: AskGateInput): AskGates {
  const busy = input.status === 'streaming';
  const keeping = input.status === 'keeping';
  const kept = input.status === 'kept';
  const inputLocked =
    busy || keeping || kept || input.warming || input.linking || input.recording || input.transcribing;
  const sendDisabled =
    inputLocked ||
    (!input.complaint.trim() && !input.addImageReady) ||
    (!input.addImageReady && !input.focusChosen);
  const linkSendDisabled = busy || keeping || kept || input.warming || input.linking || !input.linkInput.trim();
  return { inputLocked, sendDisabled, linkSendDisabled };
}

export type RequestChipsInput = {
  suggestions: string[] | null;
  askOpen: boolean;
  inputMode: InputMode;
  complaint: string;
  messageCount: number;
  readyCount: number;
  kept: boolean;
};

// Suggested requests only show on a fresh, empty Ask composer.
export function showRequestChips(input: RequestChipsInput): boolean {
  return (
    input.suggestions !== null &&
    input.suggestions.length > 0 &&
    input.askOpen &&
    input.inputMode === 'Keyboard' &&
    input.complaint === '' &&
    input.messageCount === 0 &&
    input.readyCount === 0 &&
    !input.kept
  );
}

export type AdjustSurfaceInput = {
  adjustMode: boolean;
  kept: boolean;
  versionsActive: boolean;
  insertOpen: boolean;
  deleteMode: boolean;
  activeTool: PillTool | null;
  pillShowing: boolean;
};

// Resize handles and the reorder surface sit over the component only while Style
// owns it and nothing else (versions, insert, delete, Ask) is in front.
export function adjustSurfacesShown(input: AdjustSurfaceInput): boolean {
  return (
    input.adjustMode &&
    !input.kept &&
    !input.versionsActive &&
    !input.insertOpen &&
    !input.deleteMode &&
    input.activeTool !== 'Ask' &&
    input.pillShowing
  );
}

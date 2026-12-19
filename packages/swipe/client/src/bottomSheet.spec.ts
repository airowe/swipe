import { describe, expect, it } from 'bun:test';
import {
  ADJUST_COLOR_TAB_HEIGHT,
  ADJUST_MIN_SHEET_HEIGHT,
  SHEET_COLLAPSED_HEIGHT,
  SHEET_MAX_SCREEN_FRACTION,
  adjustSheetCap,
  dragSheetHeight,
  maxSheetHeight,
  settleSheetHeight,
  sheetExpandedHeight,
} from './bottomSheet';

describe('maxSheetHeight', () => {
  it('caps the sheet at 55% of the screen height', () => {
    expect(SHEET_MAX_SCREEN_FRACTION).toBe(0.55);
    expect(maxSheetHeight(874)).toBe(481);
    expect(maxSheetHeight(1000)).toBe(550);
    expect(maxSheetHeight(600)).toBe(330);
  });
});

describe('adjustSheetCap', () => {
  it.each([
    ['iPhone 16 Pro / 17', 874],
    ['iPhone 18 Pro', 874],
    ['iPhone 17e', 852],
    ['iPhone 18 Pro Max', 932],
    ['iPhone SE', 667],
  ])('fits the whole color tab on %s', (_name, windowHeight) => {
    const cap = adjustSheetCap(windowHeight);
    expect(cap).toBeGreaterThanOrEqual(ADJUST_MIN_SHEET_HEIGHT);
    expect(sheetExpandedHeight(ADJUST_COLOR_TAB_HEIGHT, cap)).toBe(ADJUST_COLOR_TAB_HEIGHT);
  });

  it('keeps the color tab visible on a normal screen with the keyboard open', () => {
    const cap = adjustSheetCap(874, 336);
    expect(cap).toBeGreaterThanOrEqual(ADJUST_COLOR_TAB_HEIGHT);
  });

  it('never shrinks below the minimum when the keyboard leaves little room', () => {
    expect(adjustSheetCap(667, 300)).toBeGreaterThanOrEqual(160);
  });
});

describe('sheetExpandedHeight', () => {
  it('is only as tall as its content when the content is short', () => {
    expect(sheetExpandedHeight(300, 481)).toBe(300);
    expect(sheetExpandedHeight(120, 481)).toBe(120);
  });

  it('caps at the screen limit when the content is tall', () => {
    expect(sheetExpandedHeight(700, 481)).toBe(481);
    expect(sheetExpandedHeight(481, 481)).toBe(481);
  });

  it('never shrinks below the collapsed handle', () => {
    expect(SHEET_COLLAPSED_HEIGHT).toBe(48);
    expect(sheetExpandedHeight(20, 481)).toBe(SHEET_COLLAPSED_HEIGHT);
    expect(sheetExpandedHeight(0, 481)).toBe(SHEET_COLLAPSED_HEIGHT);
  });
});

describe('dragSheetHeight', () => {
  it('follows the finger down and up', () => {
    expect(dragSheetHeight(300, 50, 300)).toBe(250);
    expect(dragSheetHeight(300, -60, 400)).toBe(360);
  });

  it('clamps between collapsed and expanded', () => {
    expect(dragSheetHeight(300, -200, 300)).toBe(300);
    expect(dragSheetHeight(100, 300, 300)).toBe(SHEET_COLLAPSED_HEIGHT);
  });
});

describe('settleSheetHeight', () => {
  it('opens on a fast upward flick even when the height is low', () => {
    expect(settleSheetHeight(60, 60, -0.6, 400)).toBe(400);
  });

  it('closes on a fast downward flick even when the height is high', () => {
    expect(settleSheetHeight(380, -40, 0.6, 400)).toBe(SHEET_COLLAPSED_HEIGHT);
  });

  it('settles to the nearest end on a slow release', () => {
    expect(settleSheetHeight(300, 50, 0, 400)).toBe(400);
    expect(settleSheetHeight(200, 120, 0, 400)).toBe(SHEET_COLLAPSED_HEIGHT);
  });
});

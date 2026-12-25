import { normalizeHex } from '../../shared/adjust';

export type Rgb = { r: number; g: number; b: number };
export type Hsv = { h: number; s: number; v: number };

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export function hexToRgb(hex: string): Rgb | null {
  const normalized = normalizeHex(hex);
  if (!normalized) return null;
  return {
    r: Number.parseInt(normalized.slice(1, 3), 16),
    g: Number.parseInt(normalized.slice(3, 5), 16),
    b: Number.parseInt(normalized.slice(5, 7), 16),
  };
}

function channel(value: number): string {
  const rounded = Math.min(255, Math.max(0, Math.round(value)));
  return rounded.toString(16).padStart(2, '0').toUpperCase();
}

export function rgbToHex({ r, g, b }: Rgb): string {
  return `#${channel(r)}${channel(g)}${channel(b)}`;
}

export function rgbToHsv({ r, g, b }: Rgb): Hsv {
  const red = r / 255;
  const green = g / 255;
  const blue = b / 255;
  const max = Math.max(red, green, blue);
  const min = Math.min(red, green, blue);
  const delta = max - min;
  let h = 0;
  if (delta > 0) {
    if (max === red) h = 60 * (((green - blue) / delta) % 6);
    else if (max === green) h = 60 * ((blue - red) / delta + 2);
    else h = 60 * ((red - green) / delta + 4);
  }
  if (h < 0) h += 360;
  return { h, s: max === 0 ? 0 : delta / max, v: max };
}

export function hsvToRgb({ h, s, v }: Hsv): Rgb {
  const hue = ((h % 360) + 360) % 360;
  const saturation = clamp01(s);
  const value = clamp01(v);
  const chroma = value * saturation;
  const sector = hue / 60;
  const second = chroma * (1 - Math.abs((sector % 2) - 1));
  const offset = value - chroma;
  let red = 0;
  let green = 0;
  let blue = 0;
  if (sector < 1) [red, green, blue] = [chroma, second, 0];
  else if (sector < 2) [red, green, blue] = [second, chroma, 0];
  else if (sector < 3) [red, green, blue] = [0, chroma, second];
  else if (sector < 4) [red, green, blue] = [0, second, chroma];
  else if (sector < 5) [red, green, blue] = [second, 0, chroma];
  else [red, green, blue] = [chroma, 0, second];
  return {
    r: Math.round((red + offset) * 255),
    g: Math.round((green + offset) * 255),
    b: Math.round((blue + offset) * 255),
  };
}

export function hexToHsv(hex: string): Hsv | null {
  const rgb = hexToRgb(hex);
  return rgb ? rgbToHsv(rgb) : null;
}

export function hsvToHex(hsv: Hsv): string {
  return rgbToHex(hsvToRgb(hsv));
}

const HUE_STEP = 30;
const SATURATION_STEP = 0.25;

export type WheelAction = 'increment' | 'decrement' | 'more-saturated' | 'less-saturated';

// The colour one screen reader step around the wheel, or in and out from its middle.
export function wheelColorAfter(action: WheelAction, { h, s, v }: Hsv): string {
  switch (action) {
    case 'increment':
      return hsvToHex({ h: h + HUE_STEP, s: s || 1, v });
    case 'decrement':
      return hsvToHex({ h: h - HUE_STEP, s: s || 1, v });
    case 'more-saturated':
      return hsvToHex({ h, s: s + SATURATION_STEP, v });
    case 'less-saturated':
      return hsvToHex({ h, s: s - SATURATION_STEP, v });
  }
}

export function wheelColorAt(x: number, y: number, size: number, value: number): string {
  const center = size / 2;
  const radius = Math.max(1, size / 2);
  const dx = x - center;
  const dy = y - center;
  const saturation = clamp01(Math.hypot(dx, dy) / radius);
  const hue = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
  return hsvToHex({ h: hue, s: saturation, v: value });
}

export function wheelPositionFor(hex: string, size: number): { x: number; y: number } {
  const hsv = hexToHsv(hex) ?? { h: 0, s: 0, v: 1 };
  const center = size / 2;
  const radius = (size / 2) * hsv.s;
  const angle = (hsv.h * Math.PI) / 180;
  return { x: center + Math.cos(angle) * radius, y: center + Math.sin(angle) * radius };
}

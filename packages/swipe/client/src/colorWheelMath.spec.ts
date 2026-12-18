import { describe, expect, it } from 'bun:test';
import {
  hexToHsv,
  hsvToHex,
  valueFromPosition,
  wheelColorAt,
  wheelPositionFor,
} from './colorWheelMath';

const SIZE = 120;

describe('color conversion', () => {
  it('round-trips primary and neutral hex colors through HSV', () => {
    for (const hex of ['#FF0000', '#00FF00', '#0000FF', '#FFFFFF', '#000000', '#111827', '#FDE68A']) {
      expect(hsvToHex(hexToHsv(hex)!)).toBe(hex);
    }
  });

  it('maps hue angles and saturation to known colors', () => {
    expect(hsvToHex({ h: 0, s: 1, v: 1 })).toBe('#FF0000');
    expect(hsvToHex({ h: 120, s: 1, v: 1 })).toBe('#00FF00');
    expect(hsvToHex({ h: 240, s: 1, v: 1 })).toBe('#0000FF');
    expect(hsvToHex({ h: 200, s: 0, v: 1 })).toBe('#FFFFFF');
    expect(hsvToHex({ h: 200, s: 1, v: 0 })).toBe('#000000');
    expect(hsvToHex({ h: 0, s: 0.5, v: 1 })).toBe('#FF8080');
  });

  it('returns null for invalid hex', () => {
    expect(hexToHsv('nope')).toBeNull();
    expect(hexToHsv('#12345')).toBeNull();
  });
});

describe('wheelColorAt', () => {
  const center = SIZE / 2;

  it('returns white at the center and the full hue at the rim', () => {
    expect(wheelColorAt(center, center, SIZE, 1)).toBe('#FFFFFF');
    expect(wheelColorAt(center + 100, center, SIZE, 1)).toBe('#FF0000');
    expect(wheelColorAt(center - 100, center, SIZE, 1)).toBe('#00FFFF');
    expect(wheelColorAt(center, center + 100, SIZE, 1)).toBe('#80FF00');
  });

  it('clamps points outside the wheel to full saturation and applies brightness', () => {
    expect(wheelColorAt(center + 1000, center, SIZE, 1)).toBe('#FF0000');
    expect(wheelColorAt(center + 1000, center, SIZE, 0.5)).toBe('#800000');
    expect(wheelColorAt(center, center - 1000, SIZE, 1)).toBe('#8000FF');
  });

  it('returns a color whose HSV hue and saturation match the touch angle and radius', () => {
    const x = center + Math.cos((60 * Math.PI) / 180) * center * 0.5;
    const y = center + Math.sin((60 * Math.PI) / 180) * center * 0.5;
    const hsv = hexToHsv(wheelColorAt(x, y, SIZE, 1))!;
    expect(hsv.h).toBeCloseTo(60, 0);
    expect(hsv.s).toBeCloseTo(0.5, 1);
    expect(hsv.v).toBeCloseTo(1, 2);
  });
});

describe('wheelPositionFor', () => {
  it('places the thumb from the color hue and saturation', () => {
    expect(wheelPositionFor('#FFFFFF', SIZE)).toEqual({ x: SIZE / 2, y: SIZE / 2 });
    const red = wheelPositionFor('#FF0000', SIZE);
    expect(red.x).toBeCloseTo(SIZE, 0);
    expect(red.y).toBeCloseTo(SIZE / 2, 5);
  });

  it('round-trips a full-brightness color through its wheel position', () => {
    const hex = '#3B82FF';
    const point = wheelPositionFor(hex, SIZE);
    expect(wheelColorAt(point.x, point.y, SIZE, 1)).toBe(hex);
  });

  it('keeps hue and saturation of a darker color at its wheel position', () => {
    const point = wheelPositionFor('#3B82F6', SIZE);
    const hsv = hexToHsv(wheelColorAt(point.x, point.y, SIZE, 1))!;
    expect(hsv.h).toBeCloseTo(217.2, 0);
    expect(hsv.s).toBeCloseTo(0.76, 2);
  });
});

describe('valueFromPosition', () => {
  it('maps horizontal position to brightness clamped between 0 and 1', () => {
    expect(valueFromPosition(0, 100)).toBe(0);
    expect(valueFromPosition(50, 100)).toBe(0.5);
    expect(valueFromPosition(200, 100)).toBe(1);
    expect(valueFromPosition(33, 100)).toBe(0.33);
    expect(valueFromPosition(10, 0)).toBe(0);
  });
});

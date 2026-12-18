import type { PreviewStatus } from './previewState';

export type OverlayFrame = {
  left: number;
  top: number;
  width: number;
  height: number;
};

export type ImageSize = {
  width: number;
  height: number;
};

export function overlayBox(frame: OverlayFrame, image: ImageSize): OverlayFrame {
  const ratio = image.width > 0 ? image.height / image.width : 1;
  return {
    left: frame.left,
    top: frame.top,
    width: frame.width,
    height: Math.round(frame.width * ratio),
  };
}

export function overlayClip(frame: OverlayFrame, fitted: ImageSize): OverlayFrame {
  return {
    left: frame.left,
    top: frame.top,
    width: fitted.width,
    height: Math.min(fitted.height, frame.height),
  };
}

export function overlayShowing(
  hasReference: boolean,
  visible: boolean,
  status: PreviewStatus,
): boolean {
  return hasReference && visible && status !== 'kept';
}

export function opacityFromPosition(x: number, width: number): number {
  if (width <= 0) return 0;
  const raw = x / width;
  const clamped = Math.min(1, Math.max(0, raw));
  return Math.round(clamped * 100) / 100;
}

export type MobbinInspiration = {
  appName: string;
  mobbinUrl: string;
};

export type ReferenceImage = {
  base64: string;
  mimeType: string;
  width: number;
  height: number;
  notes?: string;
  inspiration?: MobbinInspiration;
};

export function inspirationLabel(image: ReferenceImage): string | null {
  return image.inspiration ? `Inspiration: ${image.inspiration.appName} (Mobbin)` : null;
}

export type ImageMode = 'reference' | 'add';

export function canAddToComponent(image: ReferenceImage | null): boolean {
  return image !== null && !image.inspiration;
}

export function effectiveImageMode(mode: ImageMode, image: ReferenceImage | null): ImageMode {
  return mode === 'add' && canAddToComponent(image) ? 'add' : 'reference';
}

export const MAX_REFERENCE_IMAGE_DIMENSION = 1280;
export const MAX_REFERENCE_IMAGE_BYTES = 1_500_000;

export function fitWithin(
  width: number,
  height: number,
  max = MAX_REFERENCE_IMAGE_DIMENSION,
): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (longest <= max || longest === 0) return { width, height };
  const scale = max / longest;
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

export function base64Bytes(base64: string): number {
  if (!base64) return 0;
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.floor((base64.length * 3) / 4) - padding;
}

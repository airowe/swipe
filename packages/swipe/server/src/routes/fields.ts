import type { NexusImage } from '../nexus';
import type { PromptInspiration } from '../redesign';
import { toInspiration } from '../inspiration';

// Field limits and validators shared by more than one route module.

export const MAX_REFERENCE_NOTES_CHARS = 8000;
export const MAX_COMPLAINT_CHARS = 4000;
export const MAX_SOURCE_CHARS = 512 * 1024;
export const MAX_RELATIVE_FILE_CHARS = 500;
export const MAX_NAME_CHARS = 200;
export const MAX_SIGNATURE_CHARS = 2000;
export const MAX_ALLOWED_IMPORTS = 200;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

const OPENUI_SNIPPET_ID = /^\d{3}$/;

// Only the id crosses the wire; the server resolves everything else from Open UI.
export function parseOpenUiSelection(value: unknown): { id: string } | { error: string } | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) return { error: 'openUi must be an object' };
  const { id } = value as Record<string, unknown>;
  if (typeof id !== 'string' || !OPENUI_SNIPPET_ID.test(id)) {
    return { error: 'openUi.id must be a three-digit Open UI snippet id (for example 119)' };
  }
  return { id };
}

export function parseInspiration(value: unknown): PromptInspiration | null | string {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) return 'inspiration must be an object';
  const record = value as Record<string, unknown>;
  return toInspiration(record.appName, record.mobbinUrl);
}

export function parseImage(value: unknown): NexusImage | null | string {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object') return 'image must be an object';
  const record = value as Record<string, unknown>;
  if (typeof record.base64 !== 'string' || !record.base64) return 'image base64 must be a string';
  if (typeof record.mimeType !== 'string' || !ALLOWED_IMAGE_TYPES.has(record.mimeType)) {
    return `image type must be one of ${Array.from(ALLOWED_IMAGE_TYPES).join(', ')}`;
  }
  if (record.base64.length > Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 8) {
    return 'image too large (max 4 MB after downscaling)';
  }
  if (Buffer.byteLength(record.base64, 'base64') > MAX_IMAGE_BYTES) {
    return 'image too large (max 4 MB after downscaling)';
  }
  return { base64: record.base64, mimeType: record.mimeType };
}

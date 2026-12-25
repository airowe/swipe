import { sourceHash } from './sourceHash';

// Where a JSX element is written: the file, where the element starts in it, and
// the version of the file that position is for.
export type UsagePlace = {
  relativeFile: string;
  start: number;
  hash: string;
};

const PLACE = /^([^\0]+):(\d{1,9}):([0-9a-z]{1,7})$/;
const MAX_LENGTH = 1024;

// The Babel plugin puts these in the app's code, one constant per element.
export function placeWriter(relativeFile: string, source: string): (start: number) => string {
  const hash = sourceHash(source);
  return (start) => `${relativeFile}:${start}:${hash}`;
}

export function parsePlace(value: unknown): UsagePlace | null {
  const match = typeof value === 'string' && value.length <= MAX_LENGTH ? PLACE.exec(value) : null;
  return match ? { relativeFile: match[1], start: Number(match[2]), hash: match[3] } : null;
}

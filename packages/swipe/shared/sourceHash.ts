const OFFSET_BASIS = 0x811c9dc5;
const PRIME = 0x01000193;

// FNV-1a. Tells two versions of a file apart; it protects nothing.
export function sourceHash(source: string): string {
  let hash = OFFSET_BASIS;
  for (let index = 0; index < source.length; index += 1) {
    hash = Math.imul(hash ^ source.charCodeAt(index), PRIME);
  }
  return (hash >>> 0).toString(36);
}

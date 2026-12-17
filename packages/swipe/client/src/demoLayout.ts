export function revealOffset(frameTop: number, topInset: number): number {
  return Math.max(0, Math.ceil(frameTop - topInset));
}

const MAX_CHARS = 200;

// The end of a command's output, where the reason for a failure usually is.
export function outputTail(text: string): string {
  const trimmed = text.trim();
  return trimmed.length > MAX_CHARS ? `…${trimmed.slice(-MAX_CHARS)}` : trimmed;
}

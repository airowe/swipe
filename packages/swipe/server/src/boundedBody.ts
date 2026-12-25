// Reads a response body, or cancels it and returns null once it passes maxBytes.
export async function readBoundedBody(response: Response, maxBytes: number): Promise<Buffer | null> {
  const declared = Number(response.headers.get('content-length') ?? Number.NaN);
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => {});
    return null;
  }
  const body = response.body;
  if (!body) {
    const bytes = Buffer.from(await response.arrayBuffer());
    return bytes.byteLength > maxBytes ? null : bytes;
  }
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks);
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
}

export async function readBoundedText(response: Response, maxBytes: number): Promise<string | null> {
  const bytes = await readBoundedBody(response, maxBytes);
  return bytes && new TextDecoder().decode(bytes);
}

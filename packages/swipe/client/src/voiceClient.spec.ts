import { describe, expect, it } from 'bun:test';
import { transcribeVoice } from './voiceClient';

describe('transcribeVoice', () => {
  it('uploads the audio bytes with type and token and returns the transcript', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchFn = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(
        JSON.stringify({ text: 'make it warmer', durationMs: 820, model: 'ggml-small.en.bin' }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;
    const bytes = new Uint8Array([1, 2, 3]);
    const result = await transcribeVoice(
      'http://mac:4318',
      { bytes, mimeType: 'audio/wav' },
      'secret',
      fetchFn,
    );
    expect(result).toEqual({ text: 'make it warmer', durationMs: 820, model: 'ggml-small.en.bin' });
    expect(calls[0].url).toBe('http://mac:4318/transcribe');
    expect(calls[0].init.method).toBe('POST');
    expect(calls[0].init.headers).toEqual({
      'content-type': 'audio/wav',
      'x-swipe-token': 'secret',
    });
    expect(calls[0].init.body).toBe(bytes);
  });

  it('omits the token header when there is no token', async () => {
    let headers: unknown;
    const fetchFn = (async (_url: string, init: RequestInit) => {
      headers = init.headers;
      return new Response(JSON.stringify({ text: 'hi', durationMs: 1, model: 'm' }), {
        status: 200,
      });
    }) as unknown as typeof fetch;
    await transcribeVoice('http://127.0.0.1:4318', { bytes: new Uint8Array([1]), mimeType: 'audio/wav' }, undefined, fetchFn);
    expect(headers).toEqual({ 'content-type': 'audio/wav' });
  });

  it('surfaces the server error message, such as missing whisper-cli', async () => {
    const fetchFn = (async () =>
      new Response(JSON.stringify({ error: 'whisper-cli is not installed or not on PATH.' }), {
        status: 503,
      })) as unknown as typeof fetch;
    const error = await transcribeVoice(
      'http://127.0.0.1:4318',
      { bytes: new Uint8Array([1]), mimeType: 'audio/wav' },
      undefined,
      fetchFn,
    ).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(
      'Swipe: transcription failed: whisper-cli is not installed or not on PATH.',
    );
  });

  it('rejects a response without a transcript', async () => {
    const fetchFn = (async () => new Response(JSON.stringify({}), { status: 200 })) as unknown as typeof fetch;
    await expect(
      transcribeVoice('http://127.0.0.1:4318', { bytes: new Uint8Array([1]), mimeType: 'audio/wav' }, undefined, fetchFn),
    ).rejects.toThrow('transcript');
  });
});

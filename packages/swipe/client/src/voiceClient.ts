import { notifyPairingRejected } from './pairing';

export type VoiceClip = {
  bytes: Uint8Array;
  mimeType: string;
};

export type VoiceTranscript = {
  text: string;
  durationMs: number;
  model: string;
};

async function readError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: string };
    if (body.error) return body.error;
  } catch {
    // fall through to the status code
  }
  return `HTTP ${response.status}`;
}

export async function transcribeVoice(
  serverUrl: string,
  clip: VoiceClip,
  token?: string,
  fetchFn: typeof fetch = fetch,
): Promise<VoiceTranscript> {
  const headers: Record<string, string> = { 'content-type': clip.mimeType };
  if (token) headers['x-swipe-token'] = token;
  const response = await fetchFn(`${serverUrl}/transcribe`, {
    method: 'POST',
    headers,
    body: clip.bytes as unknown as RequestInit['body'],
  });
  if (!response.ok) {
    notifyPairingRejected(serverUrl, response);
    throw new Error(`Swipe: transcription failed: ${await readError(response)}`);
  }
  const body = (await response.json()) as {
    text?: unknown;
    durationMs?: unknown;
    model?: unknown;
  };
  if (typeof body.text !== 'string') {
    throw new Error('Swipe: transcription failed: server did not return a transcript');
  }
  return {
    text: body.text,
    durationMs: typeof body.durationMs === 'number' ? body.durationMs : 0,
    model: typeof body.model === 'string' ? body.model : '',
  };
}

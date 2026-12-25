import { notifyPairingRejected } from './pairing';

type SentRequest = { serverUrl: string; token?: string };

async function errorIn(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: string };
    if (body.error) return body.error;
  } catch {
    // fall through to the status code
  }
  return `HTTP ${response.status}`;
}

// The reason a request was refused. It also unpairs when the server no longer accepts the credential.
export async function readRefusal(response: Response, { serverUrl, token }: SentRequest): Promise<string> {
  const error = await errorIn(response);
  notifyPairingRejected(serverUrl, { status: response.status, error, token });
  return error;
}

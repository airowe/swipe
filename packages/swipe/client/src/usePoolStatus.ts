import { useEffect, useState } from 'react';
import { getPairing } from './pairing';
import { errorMessage } from './panelText';
import { fetchPoolStatus, fetchSwipeToken, type PoolStatus } from './redesignClient';
import { DEFAULT_SERVER_URL } from './serverUrl';

export type PoolStatusState = {
  pool: PoolStatus | null;
  unreachable: string | null;
};

// Polls the server's model pool: quickly while it warms, slower once ready, and
// falls back to the local server when a custom URL that is not paired stops answering.
export function usePoolStatus(
  serverUrl: string,
  metroOrigin: string | null,
  onServerUrlChange: (url: string) => void,
): PoolStatusState {
  const [pool, setPool] = useState<PoolStatus | null>(null);
  const [unreachable, setUnreachable] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const check = async () => {
      let token: string | null = null;
      try {
        token = await fetchSwipeToken(metroOrigin);
        const status = await fetchPoolStatus(serverUrl, fetch, token ?? undefined);
        if (cancelled) return;
        setPool(status);
        setUnreachable(null);
        timer = setTimeout(check, status.ready ? 2000 : 800);
      } catch (error) {
        if (cancelled) return;
        if (serverUrl !== DEFAULT_SERVER_URL && getPairing()?.serverUrl !== serverUrl) {
          try {
            const localStatus = await fetchPoolStatus(DEFAULT_SERVER_URL, fetch, token ?? undefined);
            if (cancelled) return;
            onServerUrlChange(DEFAULT_SERVER_URL);
            setPool(localStatus);
            setUnreachable(null);
            return;
          } catch {
            // fall through to the unreachable message
          }
        }
        setPool(null);
        setUnreachable(errorMessage(error, serverUrl));
        timer = setTimeout(check, 1500);
      }
    };
    void check();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [serverUrl, metroOrigin, onServerUrlChange]);

  return { pool, unreachable };
}

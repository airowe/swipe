import { useEffect, useState } from 'react';
import { getPairing } from './pairing';
import { errorMessage } from './panelText';
import { fetchPoolStatus, fetchSwipeToken, type PoolStatus } from './redesignClient';
import { localServerUrl } from './serverUrl';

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
        const local = localServerUrl();
        if (serverUrl !== local && getPairing()?.serverUrl !== serverUrl) {
          try {
            const localStatus = await fetchPoolStatus(local, fetch, token ?? undefined);
            if (cancelled) return;
            onServerUrlChange(local);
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

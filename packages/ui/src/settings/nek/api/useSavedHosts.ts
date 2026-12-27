import { useCallback, useEffect, useRef, useState } from "react";
import type { INekSettingsHostApi, NekRemoteHost } from "./hostApi.js";
import { toNekConfigApiError } from "./nekErrors.js";

/** Keep IPC reads serialized: rapid connection events only require the latest snapshot. */
export function useSavedHosts(
  api: INekSettingsHostApi,
  enabled = true,
  /** Kept for callers from the pre-event-driven API; workspace status needs an explicit refresh. */
  _watchWorkspaces = false,
) {
  const [hosts, setHosts] = useState<NekRemoteHost[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const readRef = useRef<(() => Promise<void>) | null>(null);

  useEffect(() => {
    if (!enabled) {
      readRef.current = null;
      return undefined;
    }
    let active = true;
    let busy = false;
    let dirty = false;
    async function read() {
      if (busy) {
        dirty = true;
        return;
      }
      busy = true;
      do {
        dirty = false;
        try {
          const current = await api.listHosts();
          if (active) {
            setHosts(current);
            setError(null);
          }
        } catch (cause) {
          if (active) setError(toNekConfigApiError(cause).message);
        }
      } while (active && dirty);
      busy = false;
    }
    readRef.current = read;
    void read();
    const unsubscribe = api.onHostsChanged(read);
    return () => {
      active = false;
      if (readRef.current === read) readRef.current = null;
      unsubscribe();
    };
  }, [api, enabled]);

  const reload = useCallback(() => {
    void readRef.current?.();
  }, []);
  const refresh = useCallback(async () => {
    await readRef.current?.();
  }, []);
  return { hosts, error, reload, refresh };
}

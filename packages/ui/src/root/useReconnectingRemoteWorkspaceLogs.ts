import { useCallback, useEffect, useRef, useState } from "react";
import { createUuid, type IPlatformService } from "@zcode/shared";
import type { RemoteConnectionStatusEvent } from "@zcode/shared/nek-protocol";
import {
  appendRemoteConnectionRuntimeLog,
  formatRemoteConnectionLogMessage,
  type RemoteConnectionLogEntry,
} from "@/hooks/useRemoteConnectionLogs.js";
import { resolveRemoteWorkspaceReconnectLogWorkspaceKeys } from "@/root/reconnectingRemoteWorkspaceLogs.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";

const RECONNECT_RUNTIME_LOG_LIMIT = 50;

export function useReconnectingRemoteWorkspaceLogs({
  platform,
  reconnectingWorkspaceKeys,
  resolveWorkspaceTargetByKey,
  resolveWorkspaceRequestIdByKey,
}: {
  platform: Pick<IPlatformService, "onRemoteConnectionLog">;
  reconnectingWorkspaceKeys: string[];
  resolveWorkspaceTargetByKey: (
    workspaceKey: string,
  ) => import("@zcode/shared").RemoteWorkspaceSessionEntry["target"] | null;
  resolveWorkspaceRequestIdByKey?: (workspaceKey: string) => string | null;
}) {
  const { intl } = useZCodeIntl();
  const reconnectingWorkspaceKeysRef = useRef<string[]>([]);
  const [logsByWorkspaceKey, setLogsByWorkspaceKey] = useState<
    Record<string, RemoteConnectionLogEntry[]>
  >({});

  useEffect(() => {
    reconnectingWorkspaceKeysRef.current = reconnectingWorkspaceKeys;
    const reconnectingWorkspaceKeySet = new Set(reconnectingWorkspaceKeys);
    setLogsByWorkspaceKey((current) => {
      const nextEntries = Object.entries(current).filter(([workspaceKey]) =>
        reconnectingWorkspaceKeySet.has(workspaceKey),
      );
      if (nextEntries.length === Object.keys(current).length) {
        return current;
      }
      return Object.fromEntries(nextEntries);
    });
  }, [reconnectingWorkspaceKeys]);

  const appendForKeys = useCallback((keys: Iterable<string>, entry: RemoteConnectionLogEntry) => {
    setLogsByWorkspaceKey((current) => {
      const next = { ...current };
      for (const key of keys) {
        next[key] = appendRemoteConnectionRuntimeLog(next[key] ?? [], entry).slice(
          -RECONNECT_RUNTIME_LOG_LIMIT,
        );
      }
      return next;
    });
  }, []);

  // Automatic retries have a logical session ID, not a pending ConnectRemote request ID.
  const logReconnectStatus = useCallback(
    (keys: Set<string>, event: RemoteConnectionStatusEvent) => {
      if (event.kind !== "reconnecting" && event.kind !== "disconnected") return;
      const message =
        event.kind === "disconnected"
          ? intl.formatMessage({ id: "remote.nek.status.disconnected" })
          : intl.formatMessage(
              {
                id:
                  event.nextDelayMs > 0
                    ? "remote.nek.status.reconnecting"
                    : "remote.nek.status.reconnectingNow",
              },
              {
                attempt: event.attempt,
                max: event.max,
                seconds: Math.ceil(event.nextDelayMs / 1000),
              },
            );
      appendForKeys(keys, {
        id: createUuid(),
        level: event.kind === "disconnected" ? "warn" : "info",
        message,
        timestamp: new Date().toLocaleTimeString(undefined, { hour12: false }),
      });
    },
    [appendForKeys, intl],
  );

  useEffect(() => {
    const unsubscribe = platform.onRemoteConnectionLog((entry) => {
      const normalizedMessage = formatRemoteConnectionLogMessage(entry.message, intl);
      if (!normalizedMessage) {
        return;
      }

      const reconnectingKeys = reconnectingWorkspaceKeysRef.current;
      if (reconnectingKeys.length === 0) {
        return;
      }

      const reconnectingEntries = reconnectingKeys.flatMap((workspaceKey) => {
        const target = resolveWorkspaceTargetByKey(workspaceKey);
        return target
          ? [
              {
                workspaceKey,
                requestId: resolveWorkspaceRequestIdByKey?.(workspaceKey) ?? undefined,
                target,
              },
            ]
          : [];
      });

      const matchedWorkspaceKeys = resolveRemoteWorkspaceReconnectLogWorkspaceKeys({
        runtimeLabel: entry.label,
        runtimeRequestId: entry.requestId,
        reconnectingEntries,
      });
      if (matchedWorkspaceKeys.length === 0) {
        return;
      }

      appendForKeys(matchedWorkspaceKeys, {
        id: createUuid(),
        level: entry.level,
        message: normalizedMessage,
        timestamp: entry.timestamp,
      });
    });

    return unsubscribe;
  }, [appendForKeys, intl, platform, resolveWorkspaceRequestIdByKey, resolveWorkspaceTargetByKey]);

  const resetLogsForWorkspaceKey = useCallback((workspaceKey: string) => {
    setLogsByWorkspaceKey((current) => ({
      ...current,
      [workspaceKey]: [],
    }));
  }, []);

  return {
    logsByWorkspaceKey,
    logReconnectStatus,
    resetLogsForWorkspaceKey,
  };
}

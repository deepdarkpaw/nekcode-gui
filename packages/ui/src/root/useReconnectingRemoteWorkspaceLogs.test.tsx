// @vitest-environment happy-dom
import { act, cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it } from "vitest";
import { ZCodeIntlProvider } from "@/i18n/IntlProvider.js";
import { useReconnectingRemoteWorkspaceLogs } from "./useReconnectingRemoteWorkspaceLogs.js";

afterEach(cleanup);

it("shows backoff and active attempts for the bound workspace without a connect request or transport logs", () => {
  const { result, rerender } = renderHook(
    ({ keys }: { keys: string[] }) =>
      useReconnectingRemoteWorkspaceLogs({
        platform: { onRemoteConnectionLog: () => () => {} },
        reconnectingWorkspaceKeys: keys,
        resolveWorkspaceTargetByKey: () => null,
      }),
    {
      initialProps: { keys: ["A", "B"] },
      wrapper: ({ children }: { children: ReactNode }) => (
        <ZCodeIntlProvider initialLocale="zh-CN">{children}</ZCodeIntlProvider>
      ),
    },
  );
  const keys = new Set(["A"]);
  act(() => {
    result.current.logReconnectStatus(keys, { connectionId: "session-a", kind: "disconnected" });
    result.current.logReconnectStatus(keys, {
      connectionId: "session-a",
      kind: "reconnecting",
      attempt: 2,
      max: 5,
      nextDelayMs: 2000,
    });
    result.current.logReconnectStatus(keys, {
      connectionId: "session-a",
      kind: "reconnecting",
      attempt: 2,
      max: 5,
      nextDelayMs: 0,
    });
  });
  expect(result.current.logsByWorkspaceKey.A?.map((entry) => entry.message)).toEqual([
    "连接已断开",
    "连接已断开，2 秒后第 2/5 次重连",
    "正在重连（第 2/5 次）…",
  ]);
  expect(result.current.logsByWorkspaceKey.B).toBeUndefined();
  rerender({ keys: [] });
  expect(result.current.logsByWorkspaceKey).toEqual({});
});

// @vitest-environment happy-dom
import { cleanup, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { SessionSummary, TopicFrameDeliveryKind } from "@zcode/shared/zcode-protocol-v4";
import { SessionsIndexStore } from "@/v4/sessionsIndexStore.js";
import type { SessionsIndexTransport } from "@/v4/agentSessionsIndexTransport.js";
import { ZCodeIntlProvider, useZCodeIntl } from "@/i18n/IntlProvider.js";
import { collectTerminalTaskNotificationPayloads } from "./taskNotificationOrchestrator.js";

afterEach(cleanup);

function useChineseMessages() {
  return renderHook(() => useZCodeIntl().intl, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <ZCodeIntlProvider initialLocale="zh-CN">{children}</ZCodeIntlProvider>
    ),
  }).result.current.formatMessage;
}

const session: SessionSummary = {
  sessionId: "session",
  workspaceId: "scope-key",
  title: "",
  phase: "running",
  sessionEnded: false,
  hasBackgroundWork: false,
  lastActivityAt: 1,
  createdAt: 1,
};

it.each([
  {
    locale: "zh-CN",
    title: "任务已完成",
    workspacePath: "C:\\work\\fixture\\",
    untitledBody: "工作区：fixture",
    titledBody: "任务：Implement feature",
  },
  {
    locale: "en-US",
    title: "Task completed",
    workspacePath: "/work/fixture/",
    untitledBody: "Workspace: fixture",
    titledBody: "Task: Implement feature",
  },
] as const)("ZR-8 untitled completion notifications name the workspace in $locale", (entry) => {
  const { result } = renderHook(() => useZCodeIntl().intl, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <ZCodeIntlProvider initialLocale={entry.locale}>{children}</ZCodeIntlProvider>
    ),
  });
  const collect = (title: string) =>
    collectTerminalTaskNotificationPayloads({
      previousBySessionId: new Map([[session.sessionId, session]]),
      sessions: [
        {
          ...session,
          phase: "completedSuccess",
          lastOutcome: "completed",
          sessionEnded: true,
          title,
        },
      ],
      workspacePath: entry.workspacePath,
      formatMessage: result.current.formatMessage,
    });

  expect(collect("  ")).toEqual([
    {
      taskId: session.sessionId,
      status: "completed",
      title: entry.title,
      body: entry.untitledBody,
    },
  ]);
  expect(collect(" Implement feature ")).toEqual([
    { taskId: session.sessionId, status: "completed", title: entry.title, body: entry.titledBody },
  ]);
});

it("requires positive evidence for completion and never reports an interrupted or errored result as success", () => {
  const formatMessage = useChineseMessages();
  const notify = (fields: Partial<SessionSummary>, previous: SessionSummary = session) =>
    collectTerminalTaskNotificationPayloads({
      previousBySessionId: new Map([[session.sessionId, previous]]),
      sessions: [{ ...session, sessionEnded: true, ...fields }],
      workspacePath: "/work",
      formatMessage,
    }).map(({ status, title }) => [status, title]);
  expect(notify({ phase: "completedInterrupted", lastOutcome: "interrupted" })).toEqual([
    ["failed", "任务已中断"],
  ]);
  expect(notify({ phase: "error", lastOutcome: "error" })).toEqual([["failed", "任务出错"]]);
  expect(notify({ phase: "completedSuccess", lastOutcome: "error" })).toEqual([
    ["failed", "任务出错"],
  ]);
  expect(notify({ phase: "completedSuccess" })).toEqual([]);
  expect(notify({ phase: "completedInterrupted" })).toEqual([]); // external lock, no local run result
  expect(notify({ phase: "running", sessionEnded: false, lastOutcome: "completed" })).toEqual([]);
  expect(
    notify(
      { phase: "completedSuccess", lastOutcome: "completed" },
      { ...session, phase: "completedSuccess", sessionEnded: true, lastOutcome: "completed" },
    ),
  ).toEqual([]);
});

it("does not notify from the old running snapshot after SSH reconnect, but notifies the next real run once", async () => {
  const store = new SessionsIndexStore();
  const formatMessage = useChineseMessages();
  const show = vi.fn();
  const stop = store.onOnlineChange((previousBySessionId, current) => {
    for (const item of collectTerminalTaskNotificationPayloads({
      previousBySessionId,
      sessions: current.values(),
      workspacePath: "/remote",
      formatMessage,
    }))
      show(item.status, item.title);
  });
  const transport = (id: string): SessionsIndexTransport => ({
    subscribe: async () => ({ ack: { subscriptionId: id, mode: "snapshot", logEpoch: "index" } }),
    activate: () => {},
    unsubscribe: async () => {},
    resync: async () => {
      throw new Error("unexpected recovery request");
    },
    onFrame: () => () => {},
    onAssemblyFault: () => () => {},
    onRuntimeRestart: () => () => {},
  });
  const frame = (
    subscriptionId: string,
    seq: number,
    deliveryKind: TopicFrameDeliveryKind,
    fields: Partial<SessionSummary>,
  ) =>
    store.handleFrame(
      {
        topic: "sessions-index/remote",
        subscriptionId,
        fromSeq: 0,
        toSeq: seq,
        sentAt: seq,
        payload: {
          kind: "snapshot",
          snapshot: {
            protocolVersion: 1,
            workspaceId: "scope-key",
            logEpoch: "index",
            sessions: [{ ...session, ...fields }],
          },
        },
      },
      { deliveryKind },
    );
  const success = {
    phase: "completedSuccess",
    sessionEnded: true,
    lastOutcome: "completed",
  } as const;
  try {
    await store.connect(transport("old"));
    frame("old", 1, "initial", {});
    await store.replaceTransport(transport("new"));
    frame("old", 2, "online", success);
    frame("new", 2, "initial", success);
    frame("new", 3, "online", {});
    frame("new", 4, "recovery", success);
    expect(show).not.toHaveBeenCalled();
    frame("new", 5, "online", {});
    frame("new", 6, "online", {
      phase: "completedInterrupted",
      sessionEnded: true,
      lastOutcome: "interrupted",
    });
    frame("new", 7, "online", {});
    frame("new", 8, "online", success);
    frame("new", 9, "online", success);
    expect(show.mock.calls).toEqual([
      ["failed", "任务已中断"],
      ["completed", "任务已完成"],
    ]);
  } finally {
    stop();
    store.close();
  }
});

// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { PropsWithChildren, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NekSessionStats, NekSubagentRecord } from "@zcode/shared/nek-protocol";
import { TooltipProvider } from "@/components/ui/tooltip.js";
import { ZCodeIntlProvider } from "@/i18n/IntlProvider.js";
import type { NekStatusActions } from "@/nek/statusFeed/statusActions.js";
import {
  resetNekStatusActionRegistry,
  setNekStatusActions,
} from "@/nek/statusFeed/statusActions.js";
import { NekSessionStatusSlot, type NekSessionStatusCallbacks } from "./NekSessionStatusSlot.js";
import { useNekStatusStore } from "./store.js";

function wrapper({ children }: PropsWithChildren) {
  return (
    <ZCodeIntlProvider initialLocale="zh-CN">
      <TooltipProvider>{children}</TooltipProvider>
    </ZCodeIntlProvider>
  );
}

function renderView(node: ReactNode) {
  return render(node, { wrapper });
}

function record(id: string, status: NekSubagentRecord["status"] = "running"): NekSubagentRecord {
  return {
    id,
    description: `子代理 ${id}`,
    type: "worker",
    model: "model",
    background: true,
    status,
    startedAt: 0,
    ...(status === "running" ? { activity: "正在处理" } : { endedAt: 1000 }),
    ...(status === "completed" ? { finalText: "已完成正文" } : {}),
  };
}

const stats: NekSessionStats = {
  sessionFile: undefined,
  sessionId: "s",
  userMessages: 1,
  assistantMessages: 1,
  toolCalls: 0,
  toolResults: 0,
  totalMessages: 2,
  tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, total: 2 },
  cost: 0,
  contextUsage: { tokens: 84_000, contextWindow: 200_000, percent: 42 },
};

function callbacks(overrides: Partial<NekSessionStatusCallbacks> = {}): NekSessionStatusCallbacks {
  return {
    onStopSubagent: vi.fn(async () => undefined),
    onFocusSubagent: vi.fn(),
    onOpenPlan: vi.fn(),
    onJumpToTodo: vi.fn(),
    canJumpToTodo: () => true,
    getComposerText: () => "",
    setComposerText: vi.fn(),
    focusComposerAtEnd: vi.fn(),
    ...overrides,
  };
}

/**
 * feed 在见到会话帧时登记的动作。状态卡只从注册表取这些 RPC 动作，
 * pane 只提供需要 composer / 侧栏 / 行跳转的回调（见 `NekSessionStatusCallbacks`）。
 */
function statusActions(overrides: Partial<NekStatusActions> = {}): NekStatusActions {
  return {
    abort: vi.fn(async () => undefined),
    abortRetry: vi.fn(async () => undefined),
    abortCompaction: vi.fn(async () => undefined),
    compact: vi.fn(async () => undefined),
    clearQueue: vi.fn(async () => ({ steering: ["one"], followUp: [] })),
    requeue: vi.fn(async () => undefined),
    ...overrides,
  };
}

beforeEach(() => {
  useNekStatusStore.getState().reset();
  resetNekStatusActionRegistry();
});
afterEach(() => cleanup());

describe("Nek session status slot wiring", () => {
  it("slot: returns null without active state and mounts active status views", () => {
    const empty = renderView(<NekSessionStatusSlot sessionKey="s" callbacks={callbacks()} />);
    expect(empty.container.querySelector('[data-status-view="session-status-slot"]')).toBeNull();
    empty.unmount();
    act(() => {
      useNekStatusStore
        .getState()
        .consumeEvent("s", { type: "queue_update", steering: ["one"], followUp: [] });
    });
    setNekStatusActions("s", statusActions());
    renderView(<NekSessionStatusSlot sessionKey="s" callbacks={callbacks()} />);
    expect(document.querySelector('[data-status-view="session-status-slot"]')).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "队列 1" }));
    expect(screen.getByText("one")).toBeTruthy();
  });

  it("slot: does not render RPC-bound views before the feed registers its actions", () => {
    act(() => {
      useNekStatusStore
        .getState()
        .consumeEvent("s", { type: "queue_update", steering: ["one"], followUp: [] });
    });
    const rendered = renderView(<NekSessionStatusSlot sessionKey="s" callbacks={callbacks()} />);
    expect(rendered.container.querySelector('[data-status-view="session-status-slot"]')).toBeNull();
  });

  it("S1: five subagents collapse into one compact section instead of stacked cards", () => {
    const stopSubagent = vi.fn(async () => undefined);
    const focusSubagent = vi.fn();
    act(() => {
      for (const [index, id] of ["a", "b", "c", "d", "e"].entries()) {
        useNekStatusStore.getState().consumeEvent("s", {
          type: "nek.subagent",
          payload: { ...record(id, index === 0 ? "running" : "completed"), startedAt: index },
        });
      }
    });
    setNekStatusActions("s", statusActions());
    renderView(
      <NekSessionStatusSlot
        sessionKey="s"
        callbacks={callbacks({
          onStopSubagent: stopSubagent,
          onFocusSubagent: focusSubagent,
        })}
      />,
    );

    // 5 个子代理只占一个折叠区：不再有逐个子代理的大卡片，也没有第二条运行中横栏。
    fireEvent.click(screen.getByRole("button", { name: "子代理 5" }));
    const sections = document.querySelectorAll<HTMLElement>(
      '[data-status-view="subagent-status-section"]',
    );
    expect(sections).toHaveLength(1);
    const section = sections[0];
    if (!section) throw new Error("expected the subagent status section");
    expect(document.querySelector('[data-status-view="subagent-card"]')).toBeNull();
    expect(document.querySelector('[data-status-view="running-subagents-bar"]')).toBeNull();
    expect(section.dataset.subagentCount).toBe("5");

    // 抽屉打开时直接显示列表，头部仍保留最长耗时 + 运行数摘要。
    const summary = within(section);
    expect(summary.getByText("子代理")).toBeTruthy();
    expect(summary.getByText(/1\s*运行中/u)).toBeTruthy();
    const rows = Array.from(
      document.querySelectorAll<HTMLElement>('[data-status-view="subagent-row"]'),
    );
    expect(rows).toHaveLength(5);
    expect(rows.map((row) => row.dataset.subagentId)).toEqual(["a", "b", "c", "d", "e"]);
    // 展开态内容固定在 max-h-48 的滚动容器内，5 个、20 个都不会撑爆状态槽。
    const list = rows[0]?.parentElement;
    expect(list?.className).toContain("max-h-48");
    expect(list?.className).toContain("overflow-y-auto");

    const first = rows[0];
    if (!first) throw new Error("expected a subagent row");
    fireEvent.click(within(first).getByRole("button", { name: "在右侧预览 子代理 a" }));
    expect(focusSubagent).toHaveBeenCalledWith("a");
    expect(screen.queryByRole("button", { name: "查看完整消息" })).toBeNull();
    expect(document.querySelector('[data-status-view="subagent-transcript"]')).toBeNull();

    // 只有运行中的行带停止按钮，且停止只停这一条。
    expect(within(first).getByRole("button", { name: "停止 子代理 a" })).toBeTruthy();
    const completed = rows[1];
    if (!completed) throw new Error("expected a completed subagent row");
    expect(within(completed).queryByRole("button", { name: "停止 子代理 b" })).toBeNull();
    fireEvent.click(within(first).getByRole("button", { name: "停止 子代理 a" }));
    expect(stopSubagent).toHaveBeenCalledWith("a");
  });

  it("SS-4: a stop failure shows its full detail and keeps retry available", async () => {
    const detail =
      "nek extension_call failed: Unknown subagent 01a1c60d-1259-7107-a279-7223aff3ad42. Please inspect the parent session.";
    const onStopSubagent = vi
      .fn()
      .mockRejectedValueOnce(new Error(detail))
      .mockResolvedValue(undefined);
    useNekStatusStore.getState().consumeEvent("s", { type: "nek.subagent", payload: record("a") });
    setNekStatusActions("s", statusActions());
    renderView(<NekSessionStatusSlot sessionKey="s" callbacks={callbacks({ onStopSubagent })} />);
    fireEvent.click(screen.getByRole("button", { name: "子代理 1" }));
    fireEvent.click(screen.getByRole("button", { name: "停止 子代理 a" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(detail);
    expect(alert.className).not.toContain("truncate");
    expect(alert.className).toContain("break-words");
    expect(
      useNekStatusStore.getState().sessions.s?.subagents.byId.a?.stopRequested,
    ).toBeUndefined();
    const retry = screen.getByRole("button", { name: "停止 子代理 a" });
    expect(retry.hasAttribute("disabled")).toBe(false);
    fireEvent.click(retry);
    await waitFor(() => expect(onStopSubagent).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });

  it("SS-1: restored absent children have no stop action even when the parent is running", () => {
    const onStopSubagent = vi.fn();
    useNekStatusStore.getState().consumeEvent("s", { type: "agent_start" });
    useNekStatusStore
      .getState()
      .consumeEvent("s", { type: "nek.subagent", payload: record("a", "aborted") });
    setNekStatusActions("s", statusActions());
    renderView(<NekSessionStatusSlot sessionKey="s" callbacks={callbacks({ onStopSubagent })} />);
    fireEvent.click(screen.getByRole("button", { name: "子代理 1" }));
    expect(screen.queryByRole("button", { name: "停止 子代理 a" })).toBeNull();
    expect(onStopSubagent).not.toHaveBeenCalled();
  });

  it("S2: an all-finished section shows the ended count instead of a running summary", () => {
    act(() => {
      for (const id of ["a", "b"]) {
        useNekStatusStore
          .getState()
          .consumeEvent("s", { type: "nek.subagent", payload: record(id, "completed") }, 2_000);
      }
    });
    setNekStatusActions("s", statusActions());
    renderView(<NekSessionStatusSlot sessionKey="s" callbacks={callbacks()} />);
    fireEvent.click(screen.getByRole("button", { name: "子代理 2" }));
    const section = document.querySelector<HTMLElement>(
      '[data-status-view="subagent-status-section"]',
    );
    if (!section) throw new Error("expected the subagent status section");
    expect(section.querySelector("[data-subagent-ended-count]")?.textContent).toBe("2");
    // 全部结束就没有"全部停止"；抽屉仍可查看已结束记录。
    expect(within(section).queryByRole("button", { name: "全部停止" })).toBeNull();
    expect(document.querySelectorAll('[data-status-view="subagent-row"]')).toHaveLength(2);
  });

  it("W2B-dock: telemetry metrics share one mutually exclusive keyboard drawer", () => {
    act(() => {
      useNekStatusStore.getState().consumeEvent("s", {
        type: "nek.state",
        payload: {
          mode: "agent",
          todos: [{ id: "todo-1", content: "检查状态", status: "pending" }],
          plans: [],
          subagents: [],
        },
      });
      useNekStatusStore
        .getState()
        .consumeEvent("s", { type: "nek.subagent", payload: record("a") });
      useNekStatusStore
        .getState()
        .consumeEvent("s", { type: "queue_update", steering: ["one"], followUp: [] });
    });
    setNekStatusActions("s", statusActions());
    renderView(<NekSessionStatusSlot sessionKey="s" callbacks={callbacks()} />);

    const bar = document.querySelector<HTMLElement>('[data-status-view="telemetry-bar"]');
    expect(bar?.className).toContain("flex-wrap");
    expect(document.querySelectorAll('[data-status-view="status-drawer"]')).toHaveLength(0);

    const todoMetric = screen.getByRole("button", { name: "待办 0/1" });
    const subagentMetric = screen.getByRole("button", { name: "子代理 1" });
    const queueMetric = screen.getByRole("button", { name: "队列 1" });
    expect(todoMetric.getAttribute("aria-controls")).toBe(
      subagentMetric.getAttribute("aria-controls"),
    );
    expect(todoMetric.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(todoMetric);
    expect(document.querySelector('[data-status-drawer="todo"]')).toBeTruthy();
    expect(todoMetric.getAttribute("aria-expanded")).toBe("true");
    expect(subagentMetric.getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelectorAll('[data-status-view="status-drawer"]')).toHaveLength(1);

    fireEvent.click(subagentMetric);
    expect(document.querySelector('[data-status-drawer="subagent"]')).toBeTruthy();
    expect(todoMetric.getAttribute("aria-expanded")).toBe("false");
    expect(subagentMetric.getAttribute("aria-expanded")).toBe("true");
    const drawer = document.querySelector<HTMLElement>('[data-status-view="status-drawer"]');
    expect(drawer?.querySelector(".overflow-y-auto")).toBeTruthy();
    fireEvent.keyDown(drawer as HTMLElement, { key: "Escape" });
    expect(document.querySelector('[data-status-view="status-drawer"]')).toBeNull();
    expect(document.activeElement).toBe(subagentMetric);

    fireEvent.click(queueMetric);
    expect(document.querySelector('[data-status-drawer="queue"]')).toBeTruthy();
  });

  it("CP-7: a failed compaction is announced once, without tooltip or raw JSON", async () => {
    const raw = 'Summarization failed: 400: {"message":"Missing session ID.","code":"x"}';
    const compact = vi.fn().mockRejectedValue(new Error(`nek compact failed: ${raw}`));
    act(() => useNekStatusStore.getState().setStats("s", stats));
    setNekStatusActions("s", statusActions({ compact }));
    renderView(<NekSessionStatusSlot sessionKey="s" callbacks={callbacks()} />);
    const button = screen.getByRole("button", { name: "压缩上下文" });
    await act(async () => fireEvent.click(button));

    const alerts = screen.getAllByRole("alert");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]?.textContent).toContain("Missing session ID.");
    expect(alerts[0]?.textContent).not.toContain("{");
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(button.hasAttribute("aria-invalid")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "详情" }));
    expect(document.querySelector("pre")?.textContent).toBe(`nek compact failed: ${raw}`);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "重试" })));
    expect(compact).toHaveBeenCalledTimes(2);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "关闭" })));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("CP-8: compaction runs in place: the compact button swaps to cancel, the meter sweeps", async () => {
    const abortCompaction = vi.fn().mockResolvedValue(undefined);
    act(() => {
      useNekStatusStore.getState().setStats("s", stats);
      useNekStatusStore
        .getState()
        .consumeEvent("s", { type: "compaction_start", reason: "manual" });
    });
    setNekStatusActions("s", statusActions({ abortCompaction }));
    renderView(<NekSessionStatusSlot sessionKey="s" callbacks={callbacks()} />);
    // 进行中的压缩不另占一行：「压缩」原位换成「取消」，占用条改为扫动。
    expect(screen.queryByRole("button", { name: "压缩上下文" })).toBeNull();
    const cancel = screen.getByRole("button", { name: "取消压缩" });
    expect(cancel.hasAttribute("disabled")).toBe(false);
    expect(
      document.querySelector('[data-status-metric="usage"] .context-meter-compacting'),
    ).toBeTruthy();
    await act(async () => {
      fireEvent.click(cancel);
    });
    expect(abortCompaction).toHaveBeenCalledTimes(1);
  });

  it("slot: todo open-plan and queue retrieve use the pane callbacks and the feed actions", async () => {
    const openPlan = vi.fn();
    const setComposerText = vi.fn();
    const focusComposerAtEnd = vi.fn();
    const clearQueue = vi.fn(async () => ({ steering: ["one"], followUp: [] }));
    act(() => {
      useNekStatusStore.getState().consumeEvent("s", {
        type: "nek.state",
        payload: {
          mode: "plan",
          todos: [{ id: "todo-1", content: "检查状态", status: "pending" }],
          plans: [],
          activePlanPath: "/workspace/PLAN.md",
          subagents: [],
        },
      });
      useNekStatusStore
        .getState()
        .consumeEvent("s", { type: "queue_update", steering: ["one"], followUp: [] });
    });
    setNekStatusActions("s", statusActions({ clearQueue }));
    renderView(
      <NekSessionStatusSlot
        sessionKey="s"
        callbacks={callbacks({
          onOpenPlan: openPlan,
          getComposerText: () => "",
          setComposerText,
          focusComposerAtEnd,
        })}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "待办 0/1" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "查看计划" }));
    });
    expect(openPlan).toHaveBeenCalledWith("/workspace/PLAN.md");

    fireEvent.click(screen.getByRole("button", { name: "队列 1" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "全部取回到输入框" }));
    });
    await waitFor(() => expect(clearQueue).toHaveBeenCalledTimes(1));
    expect(setComposerText).toHaveBeenCalledWith("one");
    expect(focusComposerAtEnd).toHaveBeenCalledTimes(1);
  });
});

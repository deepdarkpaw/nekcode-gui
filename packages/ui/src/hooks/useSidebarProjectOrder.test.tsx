// @vitest-environment happy-dom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { IServiceAccessor } from "@zcode/services";
import type { ZCodeTaskMeta } from "@zcode/shared";
import { useRemoteWorkspaceSessionStore } from "@/store/remoteWorkspaceSessionStore.js";
import { getTaskMeta, useZCodeSessionStore } from "@/store/zcodeSessionStore.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { captureComposerRecentSubmission, readComposerRecent } from "@/lib/composerRecent.js";
import {
  persistSidebarTaskPreferences,
  readSidebarTaskPreferences,
} from "@/lib/sidebarTaskPreferences.js";
import { buildTaskWorkspaceKey } from "@/lib/taskQueryCache.js";
import { createTabStore, isWorkspaceTab } from "@/store/tabStore.js";
import { useTaskQueryCacheStore } from "@/store/taskQueryCacheStore.js";
import { useWorkspaceTaskLists } from "./useWorkspaceTaskLists.js";
import { useSidebarProjectOrder } from "./useSidebarProjectOrder.js";

const { service } = vi.hoisted(() => ({
  service: {
    listTasks: vi.fn(),
    listPinnedTasks: vi.fn(),
    listArchivedTasks: vi.fn(),
    listDeletedTaskIds: vi.fn(),
    listPinnedTaskIds: async () => [],
    onDynamicWorkspaceEvent: () => () => ({ dispose() {} }),
    importAgentSessions: async () => ({ inserted: 0 }),
  },
}));
vi.mock("@/hooks/useWorkspaceServices.js", () => {
  const services = { zcodeTaskService: service };
  return { useBaseWorkspaceServices: () => services };
});

const config = { mode: "agent", modelSelection: { providerId: "mock", modelId: "model" } } as const;
const scrollRef = { current: null };

function projects(...paths: string[]) {
  const store = createTabStore(null);
  store.getState().restoreTabs(paths, 0);
  return store.getState().tabs.filter(isWorkspaceTab);
}

afterEach(() => {
  cleanup();
  useTaskQueryCacheStore.getState().clearAll();
  useRemoteWorkspaceSessionStore.getState().unregisterSession("ssh-new-task");
  useZCodeSessionStore.setState({ workspaces: {} });
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe("sidebar project order", () => {
  it("defaults existing preferences to latest chats and persists manual ordering independently", () => {
    localStorage.setItem(
      "zcode-sidebar-task-preferences",
      JSON.stringify({ organizeBy: "project", sortBy: "created" }),
    );
    const initial = readSidebarTaskPreferences();
    expect(initial).toEqual({ organizeBy: "project", sortBy: "created", projectSortBy: "recent" });
    persistSidebarTaskPreferences({ ...initial, projectSortBy: "manual" });
    expect(readSidebarTaskPreferences()).toEqual({ ...initial, projectSortBy: "manual" });
  });

  it("uses activity before pagination, including pinned but not archived/deleted rows; preserves task membership", async () => {
    const tabs = projects("/empty", "/old", "/pinned", "/recent");
    const row = (workspacePath: string, taskId: string, updatedAt: number, createdAt = 1) => ({
      workspacePath,
      taskId,
      title: taskId,
      createdAt,
      updatedAt,
      mode: "agent",
      traceId: taskId,
    });
    service.listTasks.mockImplementation(async ({ workspacePath: path }) => {
      if (path === "/recent") return [row(path, "new", 10, 10), row(path, "continued", 50)];
      if (path === "/old") return [row(path, "old", 20), row(path, "deleted", 100)];
      return [];
    });
    service.listDeletedTaskIds.mockResolvedValue(["deleted"]);
    service.listPinnedTasks.mockImplementation(async ({ workspacePath: path }) =>
      path === "/pinned" ? [row(path, "pin", 30)] : [],
    );
    service.listArchivedTasks.mockImplementation(async ({ workspacePath: path }) =>
      path === "/empty" ? [row(path, "archived", 200)] : [],
    );
    const limits = {};
    const { result, rerender } = renderHook(
      (size: number) => {
        const lists = useWorkspaceTaskLists({
          workspaceTabs: tabs,
          activeWorkspacePath: "/old",
          sortBy: "created",
          defaultVisibleLimit: size,
          visibleLimitByWorkspaceKey: limits,
        });
        const groups = new Map(
          lists.groups.map((group) => [
            buildTaskWorkspaceKey(group.workspacePath, group.workspaceIdentity),
            group,
          ]),
        );
        const { ordered } = useSidebarProjectOrder({
          tabs,
          groups,
          recent: true,
          visible: true,
          activeKey: "/old",
          scrollRef,
        });
        return { groups, paths: ordered.map((tab) => tab.workspacePath) };
      },
      { initialProps: 1 },
    );
    const expected = ["/recent", "/pinned", "/old", "/empty"];
    await waitFor(() => expect(result.current.paths).toEqual(expected));
    expect(result.current.groups.get("/pinned")?.items).toEqual([]);
    expect(result.current.groups.get("/recent")?.items.map((t) => t.taskId)).toEqual(["new"]);
    rerender(5);
    await waitFor(() => expect(result.current.groups.get("/recent")?.items).toHaveLength(2));
    expect(result.current.paths).toEqual(expected);
  });

  it("shows an accepted SSH draft while the remote list is blocked, then merges the real row", async () => {
    const path = "/project";
    const identity = "remote:ssh:dev:22:user:/project";
    const remoteSessionId = "ssh-new-task";
    const tab = { ...projects(path)[0]!, workspaceIdentity: identity, remoteSessionId };
    let release!: (rows: ZCodeTaskMeta[]) => void;
    const pending = new Promise<ZCodeTaskMeta[]>((resolve) => {
      release = resolve;
    });
    const remote = {
      ...service,
      listTasks: vi.fn(() => pending),
      listDeletedTaskIds: async () => [],
      listPinnedTasks: async () => [],
      listArchivedTasks: async () => [],
    };
    useRemoteWorkspaceSessionStore.getState().registerSession({
      sessionId: remoteSessionId,
      target: { kind: "ssh", host: "dev", username: "user", port: 22 },
      services: { zcodeTaskService: remote } as unknown as IServiceAccessor,
    });
    const options = {
      workspaceTabs: [tab],
      activeWorkspacePath: path,
      activeWorkspaceIdentity: identity,
      sortBy: "updated" as const,
      defaultVisibleLimit: 5,
      visibleLimitByWorkspaceKey: {},
    };
    const { result } = renderHook(() => useWorkspaceTaskLists(options));
    await waitFor(() => expect(remote.listTasks).toHaveBeenCalled());
    expect(result.current.groups[0]?.items).toEqual([]);
    const store = useZCodeSessionStore.getState();
    act(() => {
      store.promoteDraftTask(path, "new", "  2?  ", null, identity);
      store.setActiveTaskId(path, "new", identity);
    });
    const items = () => result.current.groups[0]!.items;
    expect(items()).toHaveLength(1);
    expect(items()[0]).toMatchObject({ taskId: "new", title: "2?", workspaceIdentity: identity });
    expect(items()[0]?.updatedAt).toBeGreaterThan(0);
    expect(getTaskMeta(store.getWorkspaceState(path, identity), "new")?.title).toBe("2?");
    expect(getTaskMeta(store.getWorkspaceState(path), "new")).toBeNull();
    expect(store.getWorkspaceState(path, identity).promotedGroupedDraftTaskByTaskId).toEqual({});
    release([
      {
        ...items()[0]!,
        title: "手动标题",
        titleOverridden: true,
        status: "completed",
        updatedAt: 10,
      },
    ]);
    await waitFor(() => expect(items()[0]?.title).toBe("手动标题"));
    expect(items()).toHaveLength(1);
    expect(items()[0]).toMatchObject({ updatedAt: 10, status: "completed" });

    // 已加载的项目也要立即插入第二条，而不是等下一轮查询；上一条保留服务端标题。
    act(() => {
      store.promoteDraftTask(path, "second", "下一条", null, identity);
      store.setActiveTaskId(path, "second", identity);
    });
    expect(items().map((task) => task.title)).toEqual(["下一条", "手动标题"]);
    expect(Object.keys(store.getWorkspaceState(path, identity).optimisticTaskListByTaskId)).toEqual(
      ["second"],
    );
  });

  it("only promotes accepted sends, handles out-of-order ACKs, and never mutates the drag order", () => {
    const tabs = projects("/a", "/b", "/nekcode");
    const params = {
      tabs,
      recent: true,
      groups: new Map(),
      visible: true,
      activeKey: "/nekcode",
      scrollRef,
    };
    const { result, rerender } = renderHook((input) => useSidebarProjectOrder(input), {
      initialProps: params,
    });
    const earlier = captureComposerRecentSubmission("/b", config);
    const later = captureComposerRecentSubmission("/nekcode", config);
    expect(result.current.ordered).toEqual(tabs);
    act(later);
    act(earlier);
    expect(result.current.ordered.map((t) => t.workspacePath)).toEqual(["/nekcode", "/b", "/a"]);
    rerender({
      ...params,
      activeKey: "/a",
      groups: new Map([["/a", { latestTaskActivityAt: Date.now() + 100 }]]),
    });
    expect(result.current.ordered[0]?.workspacePath).toBe("/nekcode");
    rerender({ ...params, recent: false });
    expect(result.current.ordered).toBe(tabs);
    expect(tabs.map((t) => t.workspacePath)).toEqual(["/a", "/b", "/nekcode"]);
  });

  it("restores the saved user timestamp, not later output, and distinguishes SSH projects sharing a path", () => {
    const tabs = projects("/local", "/remote").map((tab, i) => ({
      ...tab,
      workspacePath: "/src",
      workspaceIdentity: i ? "ssh:a" : undefined,
    }));
    localStorage.setItem(
      "zcode-model-selection-recent-v1:ssh:a",
      JSON.stringify({ ...config, submittedAt: 42 }),
    );
    const params = {
      tabs,
      groups: new Map([["/src", { latestTaskActivityAt: 20 }]]),
      recent: true,
      visible: true,
      activeKey: "/src",
      scrollRef,
    };
    const { result } = renderHook(() => useSidebarProjectOrder(params));
    expect(result.current.ordered[0]?.workspaceIdentity).toBe("ssh:a");
    const older = captureComposerRecentSubmission("/src", { ...config, mode: "plan" });
    act(captureComposerRecentSubmission("/src", config));
    act(older);
    expect(result.current.ordered[0]?.workspaceIdentity).toBeUndefined();
    expect(readComposerRecent("/src")?.mode).toBe("agent");
    expect(readComposerRecent("/src")?.submittedAt).toBeGreaterThan(42);
    expect(readComposerRecent("/src", "ssh:a")?.submittedAt).toBe(42);
  });
});

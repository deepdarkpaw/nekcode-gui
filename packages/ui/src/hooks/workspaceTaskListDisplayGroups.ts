import type { ZCodeTaskMeta } from "@zcode/shared";
import type { CachedTaskListResult } from "@/lib/taskQueryCache.js";
import {
  mergeWorkspaceTaskListItemsWithOptimistic,
  type WorkspaceOptimisticTaskOverlay,
} from "@/hooks/workspaceTaskListOptimisticOverlay.js";
import { areTaskListItemsEquivalent } from "@/hooks/workspaceTaskListRefreshSignatures.js";

interface WorkspaceTaskListDisplayConfig {
  scope: {
    workspacePath: string;
    workspaceIdentity?: string;
  };
  workspaceKey: string;
  visibleLimit: number;
  queryKey: string;
}

export interface WorkspaceTaskListGroup {
  workspacePath: string;
  workspaceIdentity?: string;
  items: ZCodeTaskMeta[];
  total: number;
  hasMore: boolean;
  hasUnread: boolean;
  latestTaskActivityAt: number;
}

export function buildWorkspaceTaskListDisplayGroups(params: {
  queryConfigs: WorkspaceTaskListDisplayConfig[];
  resultsByQueryKey: Record<string, CachedTaskListResult>;
  taskMetaByEntityKey: Record<string, ZCodeTaskMeta>;
  taskUnreadOverlayByEntityKey: Record<string, number | null>;
  optimisticTaskOverlayByWorkspaceKey: Map<string, WorkspaceOptimisticTaskOverlay>;
  previousGroupsByWorkspaceKey: Map<string, WorkspaceTaskListGroup>;
  sortBy: "created" | "updated";
}): {
  groups: WorkspaceTaskListGroup[];
  cache: Map<string, WorkspaceTaskListGroup>;
} {
  const cache = new Map<string, WorkspaceTaskListGroup>();
  const groups = params.queryConfigs.map<WorkspaceTaskListGroup>((config) => {
    const cachedResult = params.resultsByQueryKey[config.queryKey];
    const previousGroup = params.previousGroupsByWorkspaceKey.get(config.workspaceKey);
    // 首次远端查询或切换可见上限时沿用上轮列表，但仍合并刚被接纳的首发任务。
    // 直接返回旧分组会让空列表一直等到远程查询结束才显示新任务。
    const pendingGroup = cachedResult ? undefined : previousGroup;
    const cachedItems = cachedResult
      ? cachedResult.taskKeys
          .map((taskKey) => params.taskMetaByEntityKey[taskKey])
          .filter((task): task is ZCodeTaskMeta => Boolean(task))
      : (pendingGroup?.items ?? []);
    const optimisticOverlay = params.optimisticTaskOverlayByWorkspaceKey.get(config.workspaceKey);
    const items = mergeWorkspaceTaskListItemsWithOptimistic({
      items: cachedItems,
      optimisticTasks: optimisticOverlay?.tasks ?? [],
      activeTaskId: optimisticOverlay?.activeTaskId ?? null,
      sortBy: params.sortBy,
      visibleLimit: config.visibleLimit,
    });
    const total = Math.max(
      cachedResult?.total ?? pendingGroup?.total ?? cachedItems.length,
      items.length,
    );
    const hasUnread =
      pendingGroup?.hasUnread === true ||
      items.some((task) => typeof task.unreadAt === "number") ||
      (cachedResult?.unreadTaskKeys ?? []).some(
        (taskKey) => params.taskUnreadOverlayByEntityKey[taskKey] !== null,
      );
    const nextGroup = {
      workspacePath: config.scope.workspacePath,
      workspaceIdentity: config.scope.workspaceIdentity,
      items,
      total,
      hasMore: Math.max(total, items.length) > items.length,
      latestTaskActivityAt:
        cachedResult?.latestTaskActivityAt ?? pendingGroup?.latestTaskActivityAt ?? 0,
      hasUnread,
    };
    if (
      previousGroup &&
      previousGroup.workspacePath === nextGroup.workspacePath &&
      previousGroup.workspaceIdentity === nextGroup.workspaceIdentity &&
      previousGroup.latestTaskActivityAt === nextGroup.latestTaskActivityAt &&
      previousGroup.total === nextGroup.total &&
      previousGroup.hasMore === nextGroup.hasMore &&
      previousGroup.hasUnread === nextGroup.hasUnread &&
      areTaskListItemsEquivalent(previousGroup.items, nextGroup.items)
    ) {
      cache.set(config.workspaceKey, previousGroup);
      return previousGroup;
    }

    // 添加 workspace 或拖拽重排只改变 workspace 容器顺序时，
    // 每次都重建所有 group/items 数组会让 memo 行组件收到新引用，看起来像整条侧栏刷新。
    // 这里按 workspaceKey 复用等价的展示快照，只让新增或真实变更的 workspace 进入乐观加载。
    cache.set(config.workspaceKey, nextGroup);
    return nextGroup;
  });

  return { groups, cache };
}

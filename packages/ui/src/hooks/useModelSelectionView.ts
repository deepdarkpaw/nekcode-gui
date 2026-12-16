import { useCallback, useMemo, useSyncExternalStore } from "react";
import type {
  IModelSelectionService,
  ModelSelectionView,
  ModelSelectionViewInput,
} from "@zcode/services";
import { resolveEffectiveModelSelection } from "@zcode/shared/model-selection-resolution";
import { useWorkspaceServicesResolution } from "@/hooks/useWorkspaceServices.js";
import { logger } from "@/logger.js";

export type ModelSelectionState =
  | { status: "loading" }
  | { status: "ready"; view: ModelSelectionView }
  | { status: "unavailable"; reason: "remote-waiting" | "missing-target" }
  | { status: "error"; error: Error };

export interface ModelSelectionRead {
  state: ModelSelectionState;
  reload(): void;
}

const LOADING: ModelSelectionState = { status: "loading" };
const MAX_IDLE_VIEWS = 8;
const IDLE_VIEW_MS = 60_000;
const RETRY_MS = 300;

/** 只对临时读取故障静默重试一次。超时重试给新的时间预算，不重放任何提交。 */
export async function readModelView(
  service: IModelSelectionService,
  input: ModelSelectionViewInput | undefined,
  current: () => boolean,
  elapsedMs = 0,
): Promise<ModelSelectionView> {
  try {
    return await service.getView(input, { elapsedMs });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (
      !current() ||
      !/model read deadline exceeded|timed? ?out|ETIMEDOUT|ECONNRESET|model (?:admission|read) capacity exceeded|control startup retiring|model runtime process changed/i.test(
        message,
      )
    )
      throw error;
    await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
    if (!current()) throw error;
    return service.getView(input, { elapsedMs: 0 });
  }
}

interface WorkspaceView {
  state: ModelSelectionState;
  listeners: Set<() => void>;
  reload(): void;
  dispose(): void;
  retain: boolean;
}

// 只有仍在监听配置变化的目录才允许复用。服务实例隔离本机、SSH 和重连代际。
const views = new WeakMap<IModelSelectionService, Map<string, WorkspaceView>>();
const idle = new Map<WorkspaceView, ReturnType<typeof setTimeout>>();
function wake(entry: WorkspaceView) {
  clearTimeout(idle.get(entry));
  idle.delete(entry);
}

function openView(
  service: IModelSelectionService,
  key: string,
  workspacePath?: string,
): WorkspaceView {
  const scopes = views.get(service) ?? new Map<string, WorkspaceView>();
  views.set(service, scopes);
  let subscription: { dispose(): void } | undefined;
  let disposed = false;
  let request = 0;
  let active = false;
  let dirty = false;
  let startedAt = 0;
  const entry: WorkspaceView = {
    state: LOADING,
    listeners: new Set(),
    retain: false,
    reload() {
      if (disposed) return;
      if (!subscription) {
        try {
          subscription = service.onDynamicDidChange({ workspacePath })(invalidate);
        } catch (error) {
          fail(error);
          return;
        }
      }
      read(false);
    },
    dispose() {
      disposed = true;
      scopes.delete(key);
      wake(entry);
      subscription?.dispose();
    },
  };
  scopes.set(key, entry);
  function publish(state: ModelSelectionState) {
    entry.state = state;
    for (const listener of entry.listeners) listener();
  }
  function fail(cause: unknown) {
    if (idle.has(entry)) return entry.dispose();
    const error = cause instanceof Error ? cause : new Error(String(cause));
    logger.warn("[model-selection] 目标 Host View 读取失败", { error });
    publish({ status: "error", error });
  }
  function read(followUp: boolean) {
    if (!followUp) startedAt = Date.now();
    active = true;
    dirty = false;
    const id = ++request;
    const current = () => !disposed && request === id;
    publish(LOADING);
    const input = workspacePath === undefined ? undefined : { workspacePath, selection: null };
    void readModelView(
      service,
      input,
      () => current() && !idle.has(entry),
      Date.now() - startedAt,
    ).then(
      (view) => {
        if (!current()) return;
        active = false;
        if (dirty && !followUp) return read(true);
        if (dirty) return fail(new Error("Model configuration kept changing; retry the read"));
        publish({ status: "ready", view });
      },
      (error: unknown) => {
        if (!current()) return;
        active = false;
        fail(error);
      },
    );
  }
  function invalidate() {
    if (disposed) return;
    // 闲置窗口只撤销结果，不让一次设置变更同时启动所有工作区的请求。
    if (idle.has(entry)) return entry.dispose();
    if (active) dirty = true;
    else read(false);
  }
  entry.reload();
  return entry;
}

/** 同一工作区的草稿、模型菜单和分屏共享目录，切换模型和思考等级只需重新解析选择。 */
export function useModelSelectionServiceView(
  service: IModelSelectionService | null | undefined,
  enabled = true,
  unavailableReason: "remote-waiting" | "missing-target" = "remote-waiting",
  input?: ModelSelectionViewInput,
  retainForSwitch = false,
): ModelSelectionRead {
  const workspacePath = input?.workspacePath;
  const key = workspacePath ?? "";
  const subscribe = useCallback(
    (listener: () => void) => {
      if (!enabled || !service) return () => {};
      const entry = views.get(service)?.get(key) ?? openView(service, key, workspacePath);
      wake(entry);
      entry.listeners.add(listener);
      entry.retain ||= retainForSwitch;
      return () => {
        entry.listeners.delete(listener);
        if (entry.listeners.size) return;
        if (!entry.retain || entry.state.status === "error") return entry.dispose();
        idle.set(entry, setTimeout(entry.dispose, IDLE_VIEW_MS));
        if (idle.size > MAX_IDLE_VIEWS) idle.keys().next().value?.dispose();
      };
    },
    [enabled, service, key, workspacePath, retainForSwitch],
  );
  const snapshot = useCallback(
    () => (enabled && service ? (views.get(service)?.get(key)?.state ?? LOADING) : LOADING),
    [enabled, service, key],
  );
  const observed = useSyncExternalStore(subscribe, snapshot, snapshot);
  const reload = useCallback(() => {
    if (enabled && service) views.get(service)?.get(key)?.reload();
  }, [enabled, service, key]);
  const selection = input?.selection;
  const state = useMemo<ModelSelectionState>(() => {
    if (!enabled || !service) return { status: "unavailable", reason: unavailableReason };
    if (observed.status !== "ready" || selection === undefined) return observed;
    const { effectiveSelection: _selection, selectionIssue: _issue, ...catalog } = observed.view;
    return {
      status: "ready",
      view: { ...catalog, ...resolveEffectiveModelSelection({ selection, catalog }) },
    };
  }, [enabled, service, unavailableReason, observed, selection]);
  return { state, reload };
}

/** 模型候选只来自明确 Workspace Target；等待远端时不读取 Local/Base Host。 */
export function useModelSelectionView(
  workspacePath: string | null | undefined,
  remoteSessionId?: string | null,
  workspaceIdentity?: string | null,
  remoteTarget?: unknown,
  input?: ModelSelectionViewInput,
): ModelSelectionRead {
  const hasTarget = Boolean(workspacePath?.trim() || workspaceIdentity?.trim());
  const resolution = useWorkspaceServicesResolution(
    workspacePath,
    remoteSessionId,
    workspaceIdentity,
    remoteTarget,
  );
  const remoteWaiting = resolution.connectionKind === "remote-waiting";
  return useModelSelectionServiceView(
    resolution.services.modelSelectionService,
    hasTarget && !remoteWaiting,
    hasTarget ? "remote-waiting" : "missing-target",
    input,
  );
}

import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { AttachmentRef } from "@zcode/shared/zcode-protocol-v4";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { useNekStatusActions, type NekStatusActions } from "@/nek/statusFeed/statusActions.js";
import { useNekStatusStore } from "./store.js";
import { NekQueueBarView } from "./NekQueueBarView.js";
import { NekStatusTelemetryBar, countSubagents } from "./NekStatusTelemetryBar.js";
import { NekSubagentStatusSection } from "./NekSubagentStatusSection.js";
import { NekTodoPanelView } from "./NekTodoPanelView.js";
import { NekUsageIndicatorView } from "./NekUsageIndicatorView.js";
import type { StatusDrawerControl, StatusDrawerKind } from "./statusDrawer.js";
import { StatusErrorDetail } from "./StatusNotice.js";
import { compactionFailure } from "./useCompactionController.js";
import { retryErrorText } from "./useRetryBannerController.js";

/**
 * 状态卡需要的 pane 级回调：需要 composer / 侧栏 / 行跳转的那部分动作。
 * 只依赖 agent 服务的动作（abort / compact / 队列）由 status feed 登记，
 * 见 `statusFeed/statusActions.ts`，pane 不转发。
 */
export interface NekSessionStatusCallbacks {
  composerScopeKey?: string;
  onStopSubagent: (id: string) => Promise<void>;
  onFocusSubagent: (id: string) => void;
  onOpenPlan: (path: string) => Promise<void> | void;
  onJumpToTodo: (id: string) => void;
  canJumpToTodo: (id: string) => boolean;
  getComposerText: () => string;
  setComposerText: (text: string) => void;
  restoreComposerAttachments?: (attachments: readonly AttachmentRef[]) => boolean;
  focusComposerAtEnd: () => void;
}

export interface NekSessionStatusSlotProps {
  sessionKey: string;
  callbacks: NekSessionStatusCallbacks;
}

const DRAWER_LABEL_IDS: Record<StatusDrawerKind, string> = {
  todo: "nek.status.todo.pending",
  subagent: "settings.nek.project.resource.agents",
  queue: "nek.status.queue.followUp",
  usage: "nek.status.usage.totals",
  retry: "nek.status.notice.details",
  compaction: "nek.status.notice.details",
};

interface NekStatusDockProps {
  sessionKey: string;
  callbacks: NekSessionStatusCallbacks;
  statusActions: NekStatusActions;
}

function NekStatusDock({ sessionKey, callbacks, statusActions }: NekStatusDockProps) {
  const { intl } = useZCodeIntl();
  const status = useNekStatusStore((state) => state.sessions[sessionKey]);
  const [activeDrawer, setActiveDrawer] = useState<StatusDrawerKind | null>(null);
  const drawerRef = useRef<HTMLDivElement | null>(null);
  const triggerRefs = useRef<Partial<Record<StatusDrawerKind, HTMLButtonElement | null>>>({});
  const drawerId = `nek-status-drawer-${useId().replaceAll(":", "")}`;

  const hasTodo = Boolean(status?.todos.length);
  const hasSubagents = Boolean(status && countSubagents(status) > 0);
  const hasQueue = Boolean(
    status && (status.queue.steering.length || status.queue.followUp.length),
  );
  const hasUsage = Boolean(status?.stats);
  const retryError = retryErrorText(status?.retry ?? null);
  const compactionError = compactionFailure(status);

  const registerTrigger = useCallback(
    (kind: StatusDrawerKind, element: HTMLButtonElement | null) => {
      triggerRefs.current[kind] = element;
    },
    [],
  );
  const focusTrigger = useCallback((kind: StatusDrawerKind) => {
    triggerRefs.current[kind]?.focus();
  }, []);
  const toggleDrawer = useCallback(
    (kind: StatusDrawerKind) => {
      if (activeDrawer === kind) {
        setActiveDrawer(null);
        focusTrigger(kind);
        return;
      }
      setActiveDrawer(kind);
    },
    [activeDrawer, focusTrigger],
  );
  const closeDrawer = useCallback(
    (kind: StatusDrawerKind | null = activeDrawer) => {
      setActiveDrawer(null);
      if (kind) focusTrigger(kind);
    },
    [activeDrawer, focusTrigger],
  );

  useEffect(() => {
    setActiveDrawer(null);
  }, [sessionKey]);

  useEffect(() => {
    if (!activeDrawer) return;
    const animationFrame = requestAnimationFrame(() => drawerRef.current?.focus());
    return () => cancelAnimationFrame(animationFrame);
  }, [activeDrawer]);

  useEffect(() => {
    if (!activeDrawer) return;
    const available: Record<StatusDrawerKind, boolean> = {
      todo: hasTodo,
      subagent: hasSubagents,
      queue: hasQueue,
      usage: hasUsage,
      retry: retryError !== undefined,
      compaction: compactionError !== undefined,
    };
    if (!available[activeDrawer]) setActiveDrawer(null);
  }, [activeDrawer, compactionError, hasQueue, hasSubagents, hasTodo, hasUsage, retryError]);

  if (!status) return null;

  const drawer: StatusDrawerControl = {
    id: drawerId,
    active: activeDrawer,
    toggle: toggleDrawer,
    register: registerTrigger,
  };
  const drawerContent =
    activeDrawer === "todo" ? (
      <NekTodoPanelView
        sessionKey={sessionKey}
        onOpenPlan={callbacks.onOpenPlan}
        onJumpToTodo={callbacks.onJumpToTodo}
        canJumpToTodo={callbacks.canJumpToTodo}
      />
    ) : activeDrawer === "subagent" ? (
      <NekSubagentStatusSection
        sessionKey={sessionKey}
        onStop={callbacks.onStopSubagent}
        onOpenTranscript={callbacks.onFocusSubagent}
      />
    ) : activeDrawer === "queue" ? (
      <NekQueueBarView
        sessionKey={sessionKey}
        composerScopeKey={callbacks.composerScopeKey}
        clearQueue={statusActions.clearQueue}
        requeue={statusActions.requeue}
        getComposerText={callbacks.getComposerText}
        setComposerText={callbacks.setComposerText}
        restoreComposerAttachments={callbacks.restoreComposerAttachments}
        focusComposerAtEnd={callbacks.focusComposerAtEnd}
      />
    ) : activeDrawer === "usage" ? (
      <NekUsageIndicatorView sessionKey={sessionKey} onCompact={statusActions.compact} />
    ) : activeDrawer === "retry" && retryError ? (
      <StatusErrorDetail text={retryError} />
    ) : activeDrawer === "compaction" && compactionError ? (
      <StatusErrorDetail text={compactionError} />
    ) : null;

  return (
    // 状态托盘：左右各缩进 12px，底边伸到输入框背后，两者读成一个整体，不再是几张叠放的卡片。
    // 外层铺不透明底色，时间线从后面滚过时不会从两侧缩进处露出来。
    // 输入框被交互卡片隐藏时（aria-hidden）没有东西盖住底边，收回伸出的部分。
    <div
      data-status-view="session-status-slot"
      className="group/dock -mb-4 min-w-0 bg-background px-3 has-[+[aria-hidden=true]]:mb-0"
    >
      <div className="@container/dock min-w-0 divide-y divide-border rounded-xl border border-border bg-dock pb-4 group-has-[+[aria-hidden=true]]/dock:pb-0">
        {/* 托盘平时只有常驻条这一行，重试、压缩也不加行；只有用户点开详情才往上展开。 */}
        {activeDrawer ? (
          <div
            ref={drawerRef}
            id={drawerId}
            role="region"
            tabIndex={-1}
            aria-label={intl.formatMessage({ id: DRAWER_LABEL_IDS[activeDrawer] })}
            data-status-view="status-drawer"
            data-status-drawer={activeDrawer}
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              event.preventDefault();
              event.stopPropagation();
              closeDrawer(activeDrawer);
            }}
            className="max-h-80 min-w-0 overflow-y-auto rounded-t-xl p-1.5 outline-none focus-visible:ring-2 focus-visible:ring-input-border-focused/30"
          >
            {drawerContent}
          </div>
        ) : null}
        <NekStatusTelemetryBar
          key={sessionKey}
          drawer={drawer}
          sessionKey={sessionKey}
          status={status}
          statusActions={statusActions}
        />
      </div>
    </div>
  );
}

export function NekSessionStatusSlot({ sessionKey, callbacks }: NekSessionStatusSlotProps) {
  // ST-5：把当前打开的会话标为 current，store 的 LRU 淘汰不会把它挤掉。
  useEffect(() => {
    useNekStatusStore.getState().setCurrentSession(sessionKey);
  }, [sessionKey]);
  // 只依赖 agent 服务的动作由 status feed 直接提供（定义见 statusFeed/statusActions.ts）；
  // 没有登记（feed 还没见过这个会话）时不渲染需要 RPC 的视图，避免用空实现假装成功。
  const statusActions = useNekStatusActions(sessionKey);
  const active = useNekStatusStore((state) => {
    const status = state.sessions[sessionKey];
    if (!status) return false;
    return Boolean(
      status.subagents.order.length > 0 ||
      status.historyChildren?.items?.length ||
      status.todos.length > 0 ||
      status.queue.steering.length > 0 ||
      status.queue.followUp.length > 0 ||
      status.retry !== null ||
      status.compaction !== null ||
      status.compactRequest !== undefined ||
      status.stats !== undefined,
    );
  });
  if (!active || !statusActions) return null;
  return (
    <NekStatusDock sessionKey={sessionKey} callbacks={callbacks} statusActions={statusActions} />
  );
}

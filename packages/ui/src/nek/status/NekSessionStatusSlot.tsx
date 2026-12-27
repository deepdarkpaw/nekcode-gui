import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { AttachmentRef } from "@zcode/shared/zcode-protocol-v4";
import { XIcon } from "lucide-react";
import { Button } from "@/components/ui/button.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { useNekStatusActions, type NekStatusActions } from "@/nek/statusFeed/statusActions.js";
import { useNekStatusStore } from "./store.js";
import { NekCompactionBannerView } from "./NekCompactionBannerView.js";
import { NekQueueBarView } from "./NekQueueBarView.js";
import { NekRetryBannerView } from "./NekRetryBannerView.js";
import {
  NekStatusTelemetryBar,
  countSubagents,
  type StatusDrawerKind,
} from "./NekStatusTelemetryBar.js";
import { NekSubagentStatusSection } from "./NekSubagentStatusSection.js";
import { NekTodoPanelView } from "./NekTodoPanelView.js";
import { NekUsageIndicatorView } from "./NekUsageIndicatorView.js";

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
  const drawerTitleId = `${drawerId}-title`;

  const hasTodo = Boolean(status?.todos.length);
  const hasSubagents = Boolean(status && countSubagents(status) > 0);
  const hasQueue = Boolean(
    status && (status.queue.steering.length || status.queue.followUp.length),
  );
  const hasUsage = Boolean(status?.stats);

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
    };
    if (!available[activeDrawer]) setActiveDrawer(null);
  }, [activeDrawer, hasQueue, hasSubagents, hasTodo, hasUsage]);

  if (!status) return null;

  const hasTelemetry = hasTodo || hasSubagents || hasQueue || hasUsage;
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
        defaultOpen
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
    ) : null;

  return (
    <div data-status-view="session-status-slot" className="flex min-w-0 flex-col gap-1.5">
      <div data-status-view="critical-statuses" className="flex min-w-0 flex-col gap-1.5">
        <NekRetryBannerView
          sessionKey={sessionKey}
          abortRetry={statusActions.abortRetry}
          abort={statusActions.abort}
        />
        <NekCompactionBannerView
          key={sessionKey}
          sessionKey={sessionKey}
          abortCompaction={statusActions.abortCompaction}
        />
      </div>
      {hasTelemetry ? (
        <NekStatusTelemetryBar
          activeDrawer={activeDrawer}
          drawerId={drawerId}
          onToggleDrawer={toggleDrawer}
          registerTrigger={registerTrigger}
          sessionKey={sessionKey}
          status={status}
          compact={statusActions.compact}
        />
      ) : null}
      {activeDrawer ? (
        <div
          ref={drawerRef}
          id={drawerId}
          role="region"
          tabIndex={-1}
          aria-labelledby={drawerTitleId}
          data-status-view="status-drawer"
          data-status-drawer={activeDrawer}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.preventDefault();
            event.stopPropagation();
            closeDrawer(activeDrawer);
          }}
          className="min-w-0 rounded-xl border border-popover-border bg-popover p-2 shadow-md outline-none focus-visible:ring-2 focus-visible:ring-input-border-focused/30"
        >
          <div className="flex min-w-0 items-center gap-2 px-1 pb-1.5">
            <h2
              id={drawerTitleId}
              className="min-w-0 flex-1 truncate text-ui-sm font-medium text-foreground"
            >
              {intl.formatMessage({ id: "nek.status.dock.drawerTitle" })}
            </h2>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              data-status-action="closeDrawer"
              aria-label={intl.formatMessage({ id: "nek.status.dock.close" })}
              title={intl.formatMessage({ id: "nek.status.dock.close" })}
              className="size-7 rounded-md"
              onClick={() => closeDrawer(activeDrawer)}
            >
              <XIcon aria-hidden="true" className="size-3.5" />
            </Button>
          </div>
          <div className="min-h-0 max-h-80 overflow-y-auto">{drawerContent}</div>
        </div>
      ) : null}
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
      status.stats !== undefined,
    );
  });
  if (!active || !statusActions) return null;
  return (
    <NekStatusDock sessionKey={sessionKey} callbacks={callbacks} statusActions={statusActions} />
  );
}

import { useMemo } from "react";
import { useAsyncAction } from "@/hooks/useAsyncAction.js";
import { useNowTicker } from "@/hooks/useNowTicker.js";
import { useNekStatusStore } from "./store.js";
import {
  ACTION_BUSY,
  type StatusActionHandle,
  type StatusKeyDown,
  type StatusMessage,
} from "./controllerTypes.js";
import { formatDuration, summarizeStatusError } from "./format.js";
import type { NekSessionStatus } from "./types.js";
import { useCompactSession } from "./useCompactSession.js";

export interface CompactionControllerProps {
  sessionKey: string;
  abortCompaction: () => Promise<void>;
  /** 失败后的"重试"：重新发起一次手动压缩。 */
  compact: () => Promise<void>;
}

const REASON_MESSAGES: Record<"manual" | "threshold" | "overflow", StatusMessage> = {
  manual: { id: "nek.status.compaction.manual" },
  threshold: { id: "nek.status.compaction.threshold" },
  overflow: { id: "nek.status.compaction.overflow" },
};

export interface CompactionController {
  view: {
    visible: boolean;
    phase?: "running" | "failed";
    reason?: "manual" | "threshold" | "overflow";
    message?: StatusMessage;
    elapsedMs?: number;
    elapsed?: string;
    /** 原始报错全文；一次失败只在这里展示，事件与 RPC 拒绝不各报一遍。 */
    error?: string;
    errorSummary?: string;
  };
  actions: {
    cancelCompaction: StatusActionHandle;
    retry: StatusActionHandle;
    dismiss: StatusActionHandle;
  };
  onKeyDown: StatusKeyDown;
}

/** nek 先发 compaction_end 再拒绝 RPC：事件里的原因优先，没有事件时才用 RPC 的原因。 */
export function compactionFailure(status: NekSessionStatus | undefined): string | undefined {
  if (status?.compaction?.phase === "failed") return status.compaction.message;
  const request = status?.compactRequest;
  return !status?.compaction && request?.pending === false ? request.error : undefined;
}

/** 压缩进行中：事件已到，或手动请求刚发出、事件还没到。 */
export function isCompacting(status: NekSessionStatus): boolean {
  return status.compaction?.phase === "running" || status.compactRequest?.pending === true;
}

export function useCompactionController({
  sessionKey,
  abortCompaction,
  compact,
}: CompactionControllerProps): CompactionController {
  const status = useNekStatusStore((state) => state.sessions[sessionKey]);
  const compaction = status?.compaction ?? null;
  const requestPending = status?.compactRequest?.pending === true;
  const failure = compactionFailure(status);
  const failed = failure !== undefined;
  const now = useNowTicker(compaction?.phase === "running" && compaction.startedAt !== undefined);
  const cancelAction = useAsyncAction(abortCompaction, { successFeedbackMs: 0 });
  const dismissAction = useAsyncAction(
    async () => {
      useNekStatusStore.setState((state) => {
        const current = state.sessions[sessionKey];
        if (!current || current.compaction?.phase === "running") return state;
        return {
          sessions: {
            ...state.sessions,
            [sessionKey]: {
              ...current,
              compaction: null,
              compactRequest: current.compactRequest?.pending ? current.compactRequest : undefined,
            },
          },
        };
      });
    },
    { successFeedbackMs: 0 },
  );
  const cancelPending = cancelAction.state.status === "pending";
  const dismissPending = dismissAction.state.status === "pending";

  const cancelCompaction: StatusActionHandle = useMemo(
    () => ({
      visible: compaction?.phase === "running",
      enabled: compaction?.phase === "running" && !cancelPending,
      ...(compaction?.phase === "running" && cancelPending ? { disabledReason: ACTION_BUSY } : {}),
      pending: cancelPending,
      error: cancelAction.state.status === "error" ? cancelAction.state.message : undefined,
      run: async () => {
        if (compaction?.phase === "running" && !cancelPending) await cancelAction.run();
      },
    }),
    [cancelAction, cancelPending, compaction],
  );
  const dismiss: StatusActionHandle = useMemo(
    () => ({
      visible: failed,
      enabled: failed && !dismissPending,
      ...(failed && dismissPending ? { disabledReason: ACTION_BUSY } : {}),
      pending: dismissPending,
      error: dismissAction.state.status === "error" ? dismissAction.state.message : undefined,
      run: async () => {
        if (failed && !dismissPending) await dismissAction.run();
      },
    }),
    [dismissAction, dismissPending, failed],
  );
  const runCompact = useCompactSession(sessionKey, compact);
  const retry: StatusActionHandle = useMemo(
    () => ({
      visible: failed,
      enabled: failed && !requestPending,
      ...(failed && requestPending ? { disabledReason: ACTION_BUSY } : {}),
      pending: false,
      run: runCompact,
    }),
    [failed, requestPending, runCompact],
  );
  const actions = { cancelCompaction, retry, dismiss };

  if (failure !== undefined) {
    return {
      view: {
        visible: true,
        phase: "failed",
        error: failure,
        errorSummary: summarizeStatusError(failure),
      },
      actions,
      onKeyDown: () => undefined,
    };
  }
  if (compaction?.phase !== "running") {
    // 请求已发出、压缩事件还没到：先给出进度，点击后不会有一段没有反馈的空档。
    return {
      view: requestPending
        ? { visible: true, phase: "running", message: REASON_MESSAGES.manual }
        : { visible: false },
      actions,
      onKeyDown: () => undefined,
    };
  }
  const elapsedMs =
    compaction.startedAt === undefined ? undefined : Math.max(0, now - compaction.startedAt);
  return {
    view: {
      visible: true,
      phase: "running",
      reason: compaction.reason,
      message: compaction.reason
        ? REASON_MESSAGES[compaction.reason]
        : { id: "nek.status.usage.compacting" },
      elapsedMs,
      elapsed: elapsedMs === undefined ? undefined : formatDuration(elapsedMs),
    },
    actions,
    onKeyDown: () => undefined,
  };
}

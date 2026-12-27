import type { NekExtensionUiRequest } from "@zcode/shared/nek-protocol";
import type {
  ActiveWorkSummary,
  ConversationRow,
  PendingInteraction,
} from "@zcode/shared/zcode-protocol-v4";

const BLOCKING_NEK_STRUCTURED_KINDS = new Set([
  "nek.ask_question",
  "nek.plan_review",
  "nek.switch_mode",
]);

/**
 * nek 的结构化交互队列是等待用户的权威事实源。
 * 不依赖卡片文案或旧 AskUserQuestion 工具字符串，避免 nek 原生交互与 v4
 * 投影的显示名称漂移后继续显示“工作中”。
 */
export function isChatLoadingBlockingNekRequest(
  request: NekExtensionUiRequest | undefined,
): boolean {
  if (!request) return false;
  if (request.method === "structured") {
    return BLOCKING_NEK_STRUCTURED_KINDS.has(request.kind);
  }
  return (
    request.method === "select" ||
    request.method === "confirm" ||
    request.method === "input" ||
    request.method === "editor"
  );
}

/**
 * 等待用户操作时，弹窗/问答卡已经是唯一进度反馈，不能再显示 loading。
 * v4 pendingInteractions 保留给旧投影兼容；nek 原生 active request 走上面的结构化事实。
 */
export function hasChatLoadingBlockingInteraction(
  interactions: readonly PendingInteraction[],
  activeRequest?: NekExtensionUiRequest,
): boolean {
  return (
    isChatLoadingBlockingNekRequest(activeRequest) ||
    interactions.some(
      (interaction) =>
        interaction.payload.kind === "userInput" &&
        interaction.payload.toolName === "AskUserQuestion",
    )
  );
}

export function hasChatLoadingBlockingActiveWork(
  activeWorks: readonly ActiveWorkSummary[],
): boolean {
  return activeWorks.some((work) => work.kind === "compact" || work.kind === "goalVerifier");
}

function hasChatLoadingBlockingMaintenanceRow(rows: readonly ConversationRow[]): boolean {
  return rows.some(
    (row) =>
      row.kind === "timelineMarker" &&
      ((row.marker.type === "compact" && row.marker.status === "running") ||
        (row.marker.type === "goalVerify" && row.marker.outcome === "running")),
  );
}

export function shouldShowTurnChatLoading({
  blockedByActiveWork,
  blockedByInteraction,
  isLastTurn,
  isRunning,
  rows,
}: {
  blockedByActiveWork: boolean;
  blockedByInteraction: boolean;
  isLastTurn: boolean;
  isRunning: boolean;
  rows: readonly ConversationRow[];
}): boolean {
  if (!isLastTurn || !isRunning || blockedByActiveWork || blockedByInteraction) {
    return false;
  }

  // pendingInteractions / activeWorks 是权威事实源，但恢复或乱序窗口
  // 可能先只有行状态；行级 fallback 避免 compact、goal verifier 已出现时
  // 底部 loading 短暂闪回。
  return !hasChatLoadingBlockingMaintenanceRow(rows);
}

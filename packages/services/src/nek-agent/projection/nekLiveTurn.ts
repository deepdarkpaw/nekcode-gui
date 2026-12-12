import type { NekRpcEvent } from "@zcode/shared/nek-protocol";
import type { ConversationRow } from "@zcode/shared/zcode-protocol-v4";
import type { NekRowIdentity } from "./nekRows.js";
import { buildTurnHeaderRow } from "./nekRows.js";
import type { NekProjectionStore } from "./nekProjectionStore.js";
import { settleNekWorkRow } from "./nekSettledWork.js";

/**
 * 事件流投影的共享状态与轮次机。
 *
 * 行身份（live 来源）：
 * - assistant 正文/思考：`resp:<assistantTimestamp>:text|thinking:<contentIndex>`
 *   （`message_update` 不带消息本体，只能用 `message_start` 记下的 response 身份）；
 * - 工具：`tool:<toolCallId>`（live 与 entries 两个来源都一致，最稳定）；
 * - 用户/自定义消息：`msg:<timestamp>:<role>`；bash：`bash:<timestamp>`；
 * - 时间线标记：`marker:<kind>:<serial>`。
 *
 * entries 路径（`loadSnapshot`）改用 `<entryId>#<内容块序号>`：两种来源的身份不同是故意的，
 * 重新读取会话一律以整份快照替换，客户端不会看到身份混用。
 */

export interface NekLiveTurn {
  entityId: string;
  turnId: string;
  startedAt: number;
  headerRowId: number;
  open: boolean;
  lastStopReason?: string;
}

export interface NekLiveContext {
  store: NekProjectionStore;
  now: () => number;
  /** Branch-local boundary, independent of the current (possibly evicted) row window. */
  hasUserInput: boolean;
  historyPages?: boolean;
  historyAnchors?: () => readonly ConversationRow[];
  turn?: NekLiveTurn;
  /** 当前 assistant response 的身份前缀（来自 `message_start.message.timestamp`）。 */
  assistantResponseKey?: string;
  assistantErrorKey?: string;
  assistantModel?: string;
  /** `resp:<...>:text:<i>` / `...:thinking:<i>` → rowId。 */
  streamRows: Map<string, number>;
  /** toolCallId → rowId。 */
  toolRows: Map<string, number>;
  markerSerial: number;
  /**
   * 正在进行的压缩所占据的 marker 行。
   *
   * 不变量：同一次压缩全生命周期占同一条 marker row（running → 终态 upsert），
   * 所以 `compaction_start` 只在这里登记身份，`compaction_end` 复用同一 rowId 收口，
   * 不再另起一条终态行（否则 running 行会永久残留并阻塞 `chatLoadingVisibility`）。
   */
  activeCompactEntityId: string | undefined;
  /** 刚收口的压缩行；紧随其后的 `entry_appended(compaction)` 把 summaryRef 补到这行上。 */
  lastCompletedCompactEntityId?: string;
  /** 上一个 `compaction_end` 已成功收口，等待同一次压缩的 `entry_appended(compaction)` 补摘要。 */
  pendingCompactionEntrySync: boolean;
}

export function createNekLiveContext(
  store: NekProjectionStore,
  now: () => number = Date.now,
): NekLiveContext {
  const header = store.window.findLast((row) => row.kind === "turnHeader");
  return {
    store,
    now,
    hasUserInput: false,
    ...(header?.kind === "turnHeader" && header.entityId && header.state === "running"
      ? {
          turn: {
            entityId: header.entityId,
            turnId: header.turnId,
            startedAt: header.startedAt,
            headerRowId: header.rowId,
            open: true,
          },
        }
      : {}),
    streamRows: new Map(),
    toolRows: new Map(),
    markerSerial: 0,
    activeCompactEntityId: undefined,
    pendingCompactionEntrySync: false,
  };
}

export function rowIdentity(
  entityId: string,
  rowId: number,
  turnId: string,
  createdAt: number,
): NekRowIdentity {
  return { entityId, rowId, turnId, createdAt };
}

export function currentTurnId(ctx: NekLiveContext): string {
  return ctx.turn?.turnId ?? "turn-0";
}

/** 确保有一轮在进行（没有就开一轮，并落下轮头行）。 */
export function ensureTurn(
  ctx: NekLiveContext,
  startedAt: number,
  source?: { turnId: string; headerRowId?: number },
): NekLiveTurn {
  if (ctx.turn?.open) return ctx.turn;
  closeTurn(ctx, "completedSuccess");
  const liveEntityId = source?.turnId ?? `turn:${startedAt}`;
  const rowId = source?.headerRowId ?? ctx.store.allocate(liveEntityId);
  const previous = source?.headerRowId === undefined ? ctx.store.getRow(rowId) : undefined;
  const entityId = previous?.kind === "turnHeader" ? previous.turnId : liveEntityId;
  const turn: NekLiveTurn = {
    entityId,
    turnId: entityId,
    startedAt,
    headerRowId: rowId,
    open: true,
  };
  const header = buildTurnHeaderRow(rowIdentity(entityId, rowId, entityId, startedAt), {
    state: "running",
  });
  // 用户行先落盘时，轮头在它之前已有固定位置，不能在末尾另分配一个 ID。
  if (source?.headerRowId !== undefined) ctx.store.restoreAnchor(header);
  else ctx.store.add(header);
  ctx.turn = turn;
  return turn;
}

/** 结束当前轮（`agent_settled`、新用户输入到来、或回合被中止）。幂等。 */
export function closeTurn(
  ctx: NekLiveContext,
  state: "completedSuccess" | "completedInterrupted" | "failed",
): void {
  const turn = ctx.turn;
  if (!turn?.open) return;
  turn.open = false;
  const endedAt = ctx.now();
  for (const row of ctx.store.window) {
    if (row.turnId !== turn.turnId) continue;
    const settled = settleNekWorkRow(row, endedAt);
    if (settled !== row) ctx.store.update(row.rowId, () => settled);
  }
  ctx.store.update(turn.headerRowId, (row) =>
    row.kind === "turnHeader" ? { ...row, state, endedAt } : row,
  );
}

/** 轮次级别的控制态（其余事件由 nekLiveProjection.ts 分发给各处理器）。 */
export function applyTurnLifecycleEvent(ctx: NekLiveContext, event: NekRpcEvent): boolean {
  if (event.type === "agent_start") {
    ctx.store.setState({
      control: {
        ...ctx.store.state.control,
        phase: "running",
        sessionEnded: false,
        canStop: true,
        stopState: "stoppable",
        stopTargetKind: "assistant",
        activeWorks: [{ kind: "primaryTurn", startedAt: ctx.now() }],
      },
    });
    return true;
  }
  if (event.type === "agent_settled") {
    const compactionWork = ctx.store.state.control.activeWorks.filter(
      (work) => work.kind === "compact",
    );
    const compacting = compactionWork.length > 0;
    const outcome = event.outcome ?? ctx.turn?.lastStopReason;
    const state =
      outcome === "aborted"
        ? "completedInterrupted"
        : outcome === "error"
          ? "failed"
          : "completedSuccess";
    closeTurn(ctx, state);
    ctx.store.setState({
      control: {
        ...ctx.store.state.control,
        phase: state === "failed" ? "error" : state,
        sessionEnded: !compacting,
        canStop: compacting,
        stopState: compacting ? "stoppable" : "idle",
        stopTargetKind: compacting ? "compact" : "unknown",
        activeWorks: compactionWork,
        apiRetry: null,
      },
    });
    return true;
  }
  return false;
}

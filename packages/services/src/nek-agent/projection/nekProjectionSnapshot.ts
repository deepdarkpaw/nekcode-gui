import { randomUUID } from "node:crypto";
import type {
  ActionAvailability,
  ConversationSnapshot,
  ConversationRow,
  NekPlanRevision,
  PlanItem,
  QueueItem,
  RunningSubagentSummary,
  SessionActionAvailability,
  SessionConfigState,
  SessionControl,
  SessionUsageState,
  SubagentProjectionState,
} from "@zcode/shared/zcode-protocol-v4";
import { NEK_COMPACTING_INPUT_REASON } from "@zcode/shared/nek-protocol";
import type {
  NekAssistantMessage,
  NekGuiInfo,
  NekPlanSummary,
  NekRpcSessionState,
  NekSessionEntry,
  NekState,
  NekSubagentRecord,
  NekThinkingLevel,
} from "@zcode/shared/nek-protocol";
import type { NekRowIdentity } from "./nekRows.js";
import { buildSubagentRow } from "./nekRows.js";

/**
 * 快照状态构造：把 nek 的状态/统计填成 v4 `ConversationSnapshot` 的各个键。
 *
 * entries → 行的投影在 `nekEntryProjection.ts`；本文件只负责"状态区"
 * （control / config / usage / plan / queue / availability）与行之外的公共构造。
 */

/** A projection failure is recoverable but must not erase unrelated control facts. */
export function historyFaultControl(
  control: SessionControl,
  message: string,
  at: number,
): SessionControl {
  return {
    ...control,
    phase: "error",
    lastError: {
      code: "fault.historyProjection",
      message,
      recoverable: true,
      at,
      source: "runtime",
    },
  };
}

export function summarizeUsage(
  entries: readonly NekSessionEntry[],
  options: { contextWindow?: number; usedTokens?: number } = {},
): SessionUsageState {
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let cacheWriteTokens = 0;
  let contextTokens = 0;
  for (const entry of entries) {
    if (entry.type === "usage") {
      inputTokens += entry.usage.input;
      outputTokens += entry.usage.output;
      cacheReadTokens += entry.usage.cacheRead;
      cacheWriteTokens += entry.usage.cacheWrite;
      continue;
    }
    if (entry.type !== "message" || entry.message.role !== "assistant") continue;
    const usage = (entry.message as NekAssistantMessage).usage;
    if (!usage) continue;
    inputTokens += usage.input;
    outputTokens += usage.output;
    cacheReadTokens += usage.cacheRead;
    cacheWriteTokens += usage.cacheWrite;
    // 最近一次 assistant 的 input+cacheRead+cacheWrite 是最接近"当前上下文占用"的估计。
    contextTokens = usage.input + usage.cacheRead + usage.cacheWrite + usage.output;
  }
  // 上下文档位只能来自 nek 报告的模型窗口（`get_state.model.contextWindow` 或
  // `get_session_stats.contextUsage`）：entries 里没有窗口大小，不要瞎猜。
  const maxTokens = options.contextWindow ?? 0;
  return {
    contextWindow:
      maxTokens > 0
        ? {
            usedTokens: options.usedTokens ?? contextTokens,
            maxTokens,
            autoCompactThresholdTokens: null,
          }
        : null,
    cumulative: { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens },
  };
}

/** `extension_call nek.get_state` 的 todos → v4 plan 状态。cancelled 的 todo 不进 plan。 */
export function planFromNekState(
  state: NekState | undefined,
  updatedAt = Date.now(),
): { items: PlanItem[]; updatedAt: number } | null {
  if (!state || state.todos.length === 0) return null;
  const items: PlanItem[] = [];
  for (const todo of state.todos) {
    if (todo.status === "cancelled") continue;
    items.push({
      id: todo.id,
      content: todo.content,
      status:
        todo.status === "in_progress"
          ? "inProgress"
          : todo.status === "completed"
            ? "completed"
            : "pending",
    });
  }
  return items.length === 0 ? null : { items, updatedAt };
}

const DEFAULT_THINKING_LEVELS: NekThinkingLevel[] = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
];

function identity(
  entityId: string,
  rowId: number,
  turnId: string,
  createdAt: number,
): NekRowIdentity {
  return { entityId, rowId, turnId, createdAt };
}

/** Canonical session seed comes from nek's accepted facts, never from renderer draft storage. */
export function withNekModelSelection(config: SessionConfigState): SessionConfigState {
  const { provider, model, thought } = config;
  return {
    ...config,
    modelSelection:
      provider && model
        ? {
            providerId: provider,
            modelId: model,
            ...(thought ? { options: { reasoningLevel: thought } } : {}),
          }
        : undefined,
  };
}

/** 仅模式真实变化产生一次转换标记，普通状态刷新不覆盖用户正在编辑的下一次选择。 */
export function withNekMode(config: SessionConfigState, mode: string): SessionConfigState {
  const planEnabled = mode === "plan";
  return {
    ...config,
    mode,
    planEnabled,
    ...(config.mode !== mode
      ? { planTransition: { toolCallId: `nek-mode:${randomUUID()}`, planEnabled } }
      : {}),
  };
}

/** 不从历史行或输入框模式推断执行资格：只投影 nek 的当前 active + ready 版本。 */
export function readyNekPlan(state: NekState | undefined): NekPlanRevision | undefined {
  if (state?.mode !== "plan" || !state.activePlanPath) return undefined;
  const plan = state.plans.find((plan) => plan.path === state.activePlanPath);
  if (plan?.status !== "ready" || !Number.isSafeInteger(plan.revision) || plan.revision <= 0)
    return undefined;
  return { path: plan.path, revision: plan.revision };
}

export function buildConfigState(
  state: NekRpcSessionState | undefined,
  provider: string,
  model: string,
  thought: string,
  mode: string,
): SessionConfigState {
  return withNekModelSelection({
    provider,
    model,
    thought,
    thoughtLevels: state?.model?.reasoning === false ? ["off"] : [...DEFAULT_THINKING_LEVELS],
    // nek 的 followUpMode（all / one-at-a-time）是"排队项如何消费"，不是 v4 的 queue/guide 语义：
    // 回合中的输入在 nek 里一律排队（steering 才是 guide），所以这里固定 queue。
    followupMode: "queue",
    mode,
    planEnabled: mode === "plan",
  });
}

/** 会话控制态：nek 没有 v4 那么细的状态机，这里给出最小但真实的映射。 */
export function buildControlState(
  state: NekRpcSessionState | undefined,
  phase: SessionControl["phase"],
  projectTrusted?: boolean,
): SessionControl {
  const running = state?.isStreaming === true || state?.isCompacting === true;
  return {
    phase,
    sessionEnded:
      phase === "completedSuccess" || phase === "completedInterrupted" || phase === "error",
    canStop: running,
    stopState: running ? "stoppable" : "idle",
    stopTargetKind: state?.isCompacting === true ? "compact" : running ? "assistant" : "unknown",
    activeWorks: running
      ? [{ kind: state?.isCompacting === true ? "compact" : "primaryTurn", startedAt: Date.now() }]
      : [],
    lastError: null,
    apiRetry: null,
    ...(projectTrusted === undefined ? {} : { projectTrusted }),
  };
}

const ALLOWED: ActionAvailability = { allowed: true };

type NekCapabilities = NekGuiInfo["capabilities"];

/** 执行端（本机或远端 nek）没有声明的能力不展示入口，而不是点了才失败。 */
function supported(capability: 1 | undefined): ActionAvailability {
  return capability === 1 ? ALLOWED : { allowed: false, reasonCode: "nek_upgrade_required" };
}

export function buildAvailability(
  compacting = false,
  capabilities?: NekCapabilities,
): SessionActionAvailability {
  const compactLock = compacting
    ? { allowed: false as const, reasonCode: "compactOperationLock" }
    : ALLOWED;
  return {
    fork: compactLock,
    compact: compactLock,
    switchModelConfig: ALLOWED,
    setFollowupMode: { allowed: false, reasonCode: "nek_settings_only" },
    queueEdit: supported(capabilities?.removeQueuedInput),
    sendQueuedNow: compactLock,
    stopToolCall: supported(capabilities?.abortToolCall),
  };
}

/** Snapshot and live state patches derive admission from the same accepted control facts. */
export function buildControlProjection(
  control: SessionControl,
  capabilities?: NekCapabilities,
): Pick<ConversationSnapshot, "availability" | "inputRouting"> {
  const compacting = control.activeWorks.some((work) => work.kind === "compact");
  return {
    availability: control.readOnly
      ? (Object.fromEntries(
          Object.keys(buildAvailability()).map((key) => [
            key,
            { allowed: false, reasonCode: "guard.sessionLocked" },
          ]),
        ) as SessionActionAvailability)
      : buildAvailability(compacting, capabilities),
    inputRouting: control.readOnly
      ? { mode: "reject", reasonCode: "guard.sessionLocked" }
      : compacting
        ? { mode: "enqueue", reasonCode: NEK_COMPACTING_INPUT_REASON }
        : { mode: "startNow" },
  };
}

/**
 * `queue_update` 的字符串队列 → v4 queue item。
 *
 * nek 没有队列项 id，这里先按位置给出；跨更新的稳定身份由 `NekQueueImages.reconcile` 延续。
 */
export function buildQueueItems(
  steering: readonly string[],
  followUp: readonly string[],
  admittedAt: number,
): QueueItem[] {
  const items: QueueItem[] = [];
  const append = (text: string, kind: "steering" | "followUp", index: number) => {
    const id = `nek-${kind}:${index}`;
    items.push({
      sourceCommandId: id,
      queueItemId: id,
      clientId: "nek",
      kind: "sendText",
      text,
      attachments: [],
      delivery: {
        requested: kind === "steering" ? "guide" : "queue",
        admitted: kind === "steering" ? "guide" : "queue",
      },
      order: { admissionSeq: index },
      steer: { state: kind === "steering" ? "steering" : "notRequested" },
      dispatch: { state: "queued" },
      admittedAt,
    });
  };
  steering.forEach((text, index) => append(text, "steering", index));
  followUp.forEach((text, index) => append(text, "followUp", steering.length + index));
  return items;
}

/** 组装完整快照。所有字段都必须有值，否则 `conversationProjectionStore` 的 zod 校验会拒帧。 */
export function buildConversationSnapshot(args: {
  sessionId: string;
  logEpoch: string;
  seq: number;
  revision: number;
  rows: ConversationRow[];
  totalCount: number;
  firstRowId: number | null;
  title: string;
  config: SessionConfigState;
  usage: SessionUsageState;
  plan: { items: PlanItem[]; updatedAt: number } | null;
  control: SessionControl;
  queue: { items: QueueItem[]; autoDrain: boolean };
  capabilities?: NekCapabilities;
}): ConversationSnapshot {
  return {
    protocolVersion: 1,
    sessionId: args.sessionId,
    logEpoch: args.logEpoch,
    seq: args.seq,
    revision: args.revision,
    control: args.control,
    ...buildControlProjection(args.control, args.capabilities),
    meta: { title: args.title, titleSource: args.title === "" ? "default" : "custom" },
    config: args.config,
    modelTransition: null,
    usage: args.usage,
    queue: args.queue,
    pendingInteractions: [],
    pendingCommands: [],
    backgroundWorks: [],
    subagents: buildSubagentProjection(args.rows, args.revision),
    goal: null,
    plan: args.plan,
    workspaceHookAdmission: null,
    rows: { window: args.rows, totalCount: args.totalCount, firstRowId: args.firstRowId },
  };
}

/**
 * 子代理工具 → subagent 行。`parentToolCallId` 由调用方给出（`subagent` 工具调用 id）。
 *
 * `childSessionId` 恒为 nek 的 `record.id`：它同时是 registry 的内存键和落盘会话文件名，
 * 右侧预览（`getSubagentConversation`）与侧栏 tab 同步都以它为准；内存子代理没有
 * `sessionFile` 也照样能取到 transcript，所以不拿它当"能否下钻"的判据。
 */
export function subagentRowFromRecord(
  entityId: string,
  rowId: number,
  turnId: string,
  record: NekSubagentRecord,
  parentToolCallId?: string,
): ConversationRow {
  const status =
    record.status === "completed"
      ? "success"
      : record.status === "errored"
        ? "failed"
        : record.status === "aborted"
          ? "cancelled"
          : "running";
  return buildSubagentRow(identity(entityId, rowId, turnId, record.startedAt), {
    subagentType: record.type,
    status,
    // This is the task's compact label, not the full Markdown report (available in the child tab).
    summaryText: record.description,
    ...(parentToolCallId ? { parentToolCallId } : {}),
    childSessionId: record.id,
    ...(record.background ? { backgrounded: true as const } : {}),
    startedAt: record.startedAt,
    ...(record.endedAt === undefined ? {} : { endedAt: record.endedAt }),
  });
}

/**
 * 从 subagent 行派生 v4 `subagents` 投影（`subagentProjectionStateSchema`）：
 * `running` 只列真正在跑的 child，`endedTotal` 只数终态行，`childSessionIds` 是侧栏
 * subagent tab 的存活白名单。
 *
 * 没有任何 subagent 行时返回 `undefined`：不接受"投影为空"和"这个会话没有子代理"两种
 * 事实混为一谈（schema 允许缺省，缺省即不上报）。
 */
function buildSubagentProjection(
  rows: readonly ConversationRow[],
  revision: number,
): SubagentProjectionState | undefined {
  const childSessionIds: string[] = [];
  const running: RunningSubagentSummary[] = [];
  let endedTotal = 0;
  for (const row of rows) {
    if (row.kind !== "subagent") continue;
    if (row.status === "running") {
      if (row.childSessionId) {
        running.push({
          childSessionId: row.childSessionId,
          subagentType: row.subagentType,
          title: row.summaryText,
          status: "running",
          ...(row.parentToolCallId === undefined ? {} : { toolCallId: row.parentToolCallId }),
          ...(row.startedAt === undefined ? {} : { startedAt: row.startedAt }),
        });
      }
    } else endedTotal += 1;
    if (row.childSessionId) childSessionIds.push(row.childSessionId);
  }
  if (childSessionIds.length === 0 && endedTotal === 0) return undefined;
  return { revision, childSessionIds, running, endedTotal };
}

/** `nek.get_state` 返回的计划摘要 → artifact 行（Plan 列表下钻用，不参与对话主体）。 */
export function planSummaryEntityId(plan: NekPlanSummary): string {
  return `plan:${plan.path}#r${plan.revision}`;
}

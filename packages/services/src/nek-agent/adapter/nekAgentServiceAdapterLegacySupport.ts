import type { Event } from "@zcode/rpc";
import type { HelloMessage, V4ConversationRowsRangeResult } from "@zcode/shared/zcode-protocol-v4";
import { V4_WIRE_PROTOCOL_VERSION } from "@zcode/shared/zcode-protocol-v4";
import type { NekSessionSummary } from "@zcode/shared/nek-protocol";
import type { IZCodeAgentService } from "../../zcode-agent/zcodeAgent.js";
import { ZCodeAgentRuntimeUnavailableError } from "../../zcode-agent/runtimeUnavailableError.js";
import type { NekAgentService } from "../service/nekAgentService.js";
import type { NekSessionResult } from "../service/types.js";
import type { NekAgentServiceAdapterApi, NekWorkspaceTarget } from "./types.js";
import type { NekAttachmentStaging } from "./nekAttachmentStaging.js";
import { workspaceKey } from "./frameHelpers.js";

export interface NekAgentServiceAdapterLegacyTarget extends NekAgentServiceAdapterApi {
  readonly service: NekAgentService;
  readonly logger?: { warn: (...args: unknown[]) => void };
  /** 粘贴图片的 v4 上传事务暂存。 */
  readonly attachments: NekAttachmentStaging;
  resolveSessionKey(target: NekWorkspaceTarget, sessionId?: string): string | undefined;
}

export type LegacySnapshot = Awaited<ReturnType<IZCodeAgentService["readSession"]>>;
export type LegacySessionInfo = Awaited<ReturnType<IZCodeAgentService["listSessions"]>>[number];
export type LegacySendResult = Awaited<ReturnType<IZCodeAgentService["sendPrompt"]>>;
export type LegacyCompactResult = Awaited<ReturnType<IZCodeAgentService["compactSession"]>>;
export type LegacyModelResult = Awaited<ReturnType<IZCodeAgentService["setModel"]>>;
export type LegacyThoughtResult = Awaited<ReturnType<IZCodeAgentService["setThoughtLevel"]>>;
export type LegacyModeResult = Awaited<ReturnType<IZCodeAgentService["setMode"]>>;

export type LegacyMethods = Partial<IZCodeAgentService> & {
  createSession: IZCodeAgentService["createSession"];
  resumeSession: IZCodeAgentService["resumeSession"];
  listSessions: IZCodeAgentService["listSessions"];
  readSession: IZCodeAgentService["readSession"];
  readSessionMessages: IZCodeAgentService["readSessionMessages"];
  sendPrompt: IZCodeAgentService["sendPrompt"];
  compactSession: IZCodeAgentService["compactSession"];
  setModel: IZCodeAgentService["setModel"];
  setThoughtLevel: IZCodeAgentService["setThoughtLevel"];
  setMode: IZCodeAgentService["setMode"];
  closeSession: IZCodeAgentService["closeSession"];
  sendConversationCommandV4: IZCodeAgentService["sendConversationCommandV4"];
  queryConversationCommandsV4: IZCodeAgentService["queryConversationCommandsV4"];
  /** 应用退出时等待 nek 进程关闭（`disposeServiceResourcesAndWait` 按需调用）。 */
  disposeAllAndWait: () => Promise<void>;
};

export const unsupported = <T>(operation: string): Promise<T> => {
  throw new Error(`nek 模式不支持旧 ZCode 操作：${operation}`);
};

export function emptyEvent<T>(): Event<T> {
  return () => ({ dispose: () => undefined });
}

function phaseToStatus({
  phase,
  lastOutcome,
}: NekSessionResult): LegacySnapshot["session"]["status"] {
  if (phase === "running") return "running";
  if (phase === "waiting_input") return "waiting";
  if (phase === "error") return "error";
  if (phase === "locked") return "paused";
  // 收口后 phase 已回到 idle；不能让轻量快照把刚写入索引的终态清空。
  if (lastOutcome === "completed" || lastOutcome === "error") return lastOutcome;
  return "idle";
}

/** 列表导入与快照用同一 workspace ref；仅有派生 key 会让 SSH 目录被按本机路径过滤。 */
export function legacyWorkspaceRef(target: NekWorkspaceTarget): LegacySessionInfo["workspace"] {
  return {
    workspacePath: target.workspacePath,
    ...(target.workspaceIdentity ? { workspaceIdentity: target.workspaceIdentity } : {}),
    ...(target.remoteSessionId ? { remoteSessionId: target.remoteSessionId } : {}),
    workspaceKey: workspaceKey(target),
  };
}

export function legacySnapshotFromResult(
  input: NekWorkspaceTarget,
  result: NekSessionResult,
  mode: "agent" | "plan" = "agent",
): LegacySnapshot {
  const now = Date.now();
  const status = phaseToStatus(result);
  return {
    protocol: { name: "ZCode Protocol", version: 1 },
    session: {
      sessionId: result.sessionId,
      workspace: legacyWorkspaceRef(input),
      sessionKind: "interactive",
      title: result.conversation.meta.title,
      titleSource: result.conversation.meta.titleSource,
      mode,
      status,
      createdAt: now,
      updatedAt: now,
    },
    settings: {
      model: { available: [] },
      thoughtLevel: {
        enabled: true,
        current: "medium",
        defaultLevel: "medium",
        available: [{ value: "medium", label: "medium" }],
      },
      mode: { current: mode },
    },
    projection: {
      sessionId: result.sessionId,
      status,
      mode,
      turnCount: 0,
      totalTokenCount: 0,
      contextUsed: 0,
      contextWindow: 0,
      pendingPermissions: [],
      activeToolCalls: [],
      backgroundJobs: [],
      target: null,
    },
    runtime: {
      eventSeq: result.conversation.seq,
      stateRevision: result.conversation.revision,
      pendingRequestIds: [],
    },
    messages: [],
    slashCommands: [],
  };
}

export function legacySessionInfo(
  target: NekWorkspaceTarget,
  summary: NekSessionSummary,
): LegacySessionInfo {
  const updatedAt = Date.parse(summary.modifiedAt);
  const createdAt = Date.parse(summary.createdAt);
  return {
    sessionId: summary.id,
    workspace: legacyWorkspaceRef(target),
    sessionKind: "interactive",
    title: summary.name ?? summary.firstMessage ?? "",
    titleSource: summary.name ? "custom" : "default",
    mode: "agent",
    status: summary.locked ? "paused" : "completed",
    createdAt: Number.isFinite(createdAt) ? createdAt : Date.now(),
    updatedAt: Number.isFinite(updatedAt) ? updatedAt : Date.now(),
  };
}

export async function bindingSnapshot(
  target: NekAgentServiceAdapterLegacyTarget,
  input: Parameters<IZCodeAgentService["readSession"]>[0],
  refreshLocked = false,
): Promise<LegacySnapshot> {
  const binding = await target.ensureNekSessionBinding(input, input.sessionId, refreshLocked);
  const session = target.service.getSession(binding.sessionKey);
  if (!session) throw new Error(`nek session ${input.sessionId} was not restored`);
  return legacySnapshotFromResult(input, {
    ...session,
    conversation: target.service.conversationSnapshot(binding.sessionKey),
  });
}

/**
 * `existing-only` 读快照（task index 等被动观察者）：只读 GUI 已打开的会话，绝不为了读快照
 * 恢复会话进程。会话没被打开（例如仍归终端里的 CLI 所有）时报 runtime-unavailable。
 */
export function existingBindingSnapshot(
  target: NekAgentServiceAdapterLegacyTarget,
  input: Parameters<IZCodeAgentService["readSession"]>[0],
): LegacySnapshot {
  const sessionKey = target.resolveSessionKey(input, input.sessionId);
  const session = sessionKey ? target.service.getSession(sessionKey) : undefined;
  if (!sessionKey || !session) {
    throw new ZCodeAgentRuntimeUnavailableError(
      `nek session ${input.sessionId} is not open in ${input.workspacePath}`,
    );
  }
  return legacySnapshotFromResult(input, {
    ...session,
    conversation: target.service.conversationSnapshot(sessionKey),
  });
}

export function emptyRowsResult(
  input: Parameters<IZCodeAgentService["conversationRowsRangeV4"]>[0],
): V4ConversationRowsRangeResult {
  return {
    rows: [],
    atSeq: 0,
    atRevision: 0,
    atLogEpoch: `nek:${workspaceKey(input)}`,
    hasMore: false,
  };
}

export function emptyHello(): HelloMessage {
  return {
    kind: "hello",
    protocolVersion: V4_WIRE_PROTOCOL_VERSION,
    connectionId: "nek-local",
    clientMode: "desktop-continuous",
    deliveryProfile: "continuous",
    serverTime: Date.now(),
    capabilities: {
      nativeDialogs: true,
      localTerminal: true,
      binaryFrames: false,
      compression: "none",
      workspaceHookReview: false,
      independentPlanState: true,
    },
    auth: {},
  };
}

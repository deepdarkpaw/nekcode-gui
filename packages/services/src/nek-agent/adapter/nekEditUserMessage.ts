import { commandPayloadSchemas, type CommandAck } from "@zcode/shared/zcode-protocol-v4";
import type { NekAgentService } from "../service/nekAgentService.js";
import { toNekPromptAttachments, type NekResolvedAttachments } from "./attachmentInput.js";
import { acceptedCommand, assertNotNekBuiltinPrompt, rejectedCommand } from "./frameHelpers.js";
import { resolveUserEntry } from "./nekUserEntryTarget.js";
import type { NekSessionBinding, NekSessionCommandEnvelope } from "./types.js";

/** 编辑后的消息已经离开当前分支、但没能重新发出：界面据此把正文交还输入框。 */
const EDIT_NOT_SENT = "fault.editNotSent";

type SubmitEdited = (
  payload: Record<string, unknown>,
  attachments: NekResolvedAttachments,
) => Promise<unknown>;

/**
 * 编辑一条已发送的消息：回到它之前，再把新正文当作新消息发出。
 *
 * nek 的会话是一棵树，`navigate_tree` 只移动当前分支：原消息及其后的回复仍保存在会话文件里，
 * 已经改动的工作区文件也不会还原。
 *
 * 目标用 entryId 定位（条目不可变），因此不校验 revision：运行中每秒都会推进 revision，
 * 校验它只会让“运行中编辑”必然失败。分支是否换过由 logEpoch 判定。
 */
export async function editUserMessage(
  service: NekAgentService,
  binding: NekSessionBinding,
  envelope: NekSessionCommandEnvelope,
  submit: SubmitEdited,
): Promise<CommandAck> {
  const payload = commandPayloadSchemas.editUserQuery.parse(envelope.payload);
  const { sessionKey, sessionId } = binding;
  const snapshot = service.conversationSnapshot(sessionKey);
  const reject = (status: "stale" | "noop" | "rejected", reasonCode: string): CommandAck =>
    rejectedCommand(envelope, snapshot.revision, status, reasonCode);

  assertNotNekBuiltinPrompt(payload.newText);
  if (envelope.baseLogEpoch !== snapshot.logEpoch) return reject("stale", "guard.logEpochMismatch");
  if (payload.workspaceMode === "rewind") return reject("rejected", "guard.fileRewindUnavailable");
  if (service.isCompacting(sessionKey)) return reject("rejected", "guard.editWhileCompacting");
  // 排队消息是接着旧回复写的：回退后不能悄悄发出，也不能悄悄丢掉。
  if (snapshot.queue.items.length > 0) return reject("rejected", "guard.editWhileQueued");
  const user = await resolveUserEntry(service, binding, envelope, snapshot, "canEdit");
  if (!user) return reject("stale", "guard.editUserMessageOnly");

  // 原消息的图片引用只能在它还属于当前分支时读取，必须赶在回退之前。
  const attachments = await toNekPromptAttachments(
    service,
    sessionKey,
    payload.attachments ?? user.row?.attachments,
  );
  const phase = service.getSession(sessionKey)?.phase;
  if (phase === "running" || phase === "waiting_input") await service.abort(sessionKey, true);
  const moved = await service.navigateTree({ sessionKey, entryId: user.entryId });
  if (moved.cancelled) return reject("noop", "guard.editCancelled");

  const accepted = (reasonCode?: string) =>
    acceptedCommand(envelope, snapshot.revision, {
      type: "editUserQuery",
      disposition: "rewind",
      sessionId,
      ...(reasonCode ? { reasonCode } : {}),
    });
  try {
    await submit({ ...payload, text: payload.newText }, attachments);
  } catch (error) {
    return {
      ...accepted(EDIT_NOT_SENT),
      message: error instanceof Error ? error.message : String(error),
    };
  }
  return accepted();
}

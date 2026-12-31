import { createHash, randomUUID } from "node:crypto";
import {
  commandPayloadSchemas,
  PROTOCOL_V4_LIMITS,
  type AttachmentRef,
  type CommandAck,
} from "@zcode/shared/zcode-protocol-v4";
import type { NekCommandContext } from "./nekAgentServiceAdapterCommands.js";
import type { NekAttachmentStaging } from "./nekAttachmentStaging.js";
import { acceptedCommand, rejectedCommand } from "./frameHelpers.js";
import type { NekSessionBinding, NekSessionCommandEnvelope } from "./types.js";

interface StagedImage {
  uploadId: string;
  attachment: AttachmentRef;
}

/** 走与粘贴图片相同的上传事务，上限、去重与过期清理因此只有一份实现。 */
async function stageImage(
  staging: NekAttachmentStaging,
  sessionId: string,
  source: AttachmentRef,
  data: string,
): Promise<StagedImage> {
  const bytes = Buffer.from(data, "base64");
  const chunkSize = PROTOCOL_V4_LIMITS.attachmentChunkMaxBytes;
  const totalChunks = Math.ceil(bytes.length / chunkSize);
  const identity = { sessionId, uploadId: `queued-${randomUUID()}` };
  await staging.begin({
    ...identity,
    fileName: source.fileName,
    mime: source.mime,
    totalBytes: bytes.length,
    totalChunks,
    checksum: `sha256:${createHash("sha256").update(bytes).digest("hex")}`,
  });
  try {
    for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex += 1) {
      const start = chunkIndex * chunkSize;
      const dataBase64 = bytes.subarray(start, start + chunkSize).toString("base64");
      await staging.chunk({ ...identity, chunkIndex, dataBase64 });
    }
    const { ref } = await staging.commit(identity);
    const { fileName, mime } = source;
    return {
      uploadId: identity.uploadId,
      attachment: { ref, fileName, mime, bytes: bytes.length },
    };
  } catch (error) {
    await staging.abort(identity);
    throw error;
  }
}

/**
 * 只撤回一条排队消息，其余继续排队。
 *
 * 图片先落成暂存文件再撤回：nek 一放手，队列里的图片预览就会释放；没有撤回成功则丢弃暂存。
 * 条目身份由投影延续，不需要 revision 校验（运行中 revision 每秒都在变）。
 */
export async function withdrawQueueItem(
  context: NekCommandContext,
  binding: NekSessionBinding,
  envelope: NekSessionCommandEnvelope,
): Promise<CommandAck> {
  const { queueItemId } = commandPayloadSchemas.deleteQueueItem.parse(envelope.payload);
  const { attachments: staging, service } = context;
  const { sessionId, sessionKey } = binding;
  const { queue, revision } = service.conversationSnapshot(sessionKey);
  const gone = () => rejectedCommand(envelope, revision, "stale", "guard.queueItemGone");
  const item = queue.items.find((candidate) => candidate.queueItemId === queueItemId);
  if (!item) return gone();

  const staged: StagedImage[] = [];
  let removed = false;
  try {
    for (const source of item.attachments) {
      const { data } = await service.readUserImage(sessionKey, source.ref);
      staged.push(await stageImage(staging, sessionId, source, data));
    }
    removed = await service.withdrawQueued({ sessionKey, item });
  } finally {
    if (!removed) for (const { uploadId } of staged) await staging.abort({ sessionId, uploadId });
  }
  if (!removed) return gone();
  return acceptedCommand(envelope, revision, {
    type: "deleteQueueItem",
    attachments: staged.map(({ attachment }) => attachment),
  });
}

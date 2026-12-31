import type { NekStatusQueue } from "@zcode/shared/nek-protocol";
import type { QueueItem } from "@zcode/shared/zcode-protocol-v4";
import type { NekAgentCommandContext } from "./nekAgentServiceCommands.js";

/** 取回与清空共用一次权威撤回；要求附件元数据随实际撤回内容一同返回。 */
export async function clearQueue(
  context: NekAgentCommandContext,
  sessionKey: string,
): Promise<NekStatusQueue> {
  return await context
    .writableTarget(sessionKey)
    .client.call({ type: "clear_queue", includeAttachments: true });
}

export async function retrieveQueue(
  context: NekAgentCommandContext,
  sessionKey: string,
): Promise<NekStatusQueue> {
  return await clearQueue(context, sessionKey);
}

/**
 * 只撤回一条排队消息，其余原样保留；false 表示它已经进入对话或位置已变。
 *
 * 先登记再撤回：队列更新可能先于 RPC 结果到达，投影要知道离开的是中间这条，不是队首。
 */
export async function withdrawQueued(
  context: NekAgentCommandContext,
  input: { sessionKey: string; item: Pick<QueueItem, "queueItemId" | "text" | "delivery"> },
): Promise<boolean> {
  const { client, projector, capabilities } = context.writableTarget(input.sessionKey);
  if (capabilities?.removeQueuedInput !== 1)
    throw new Error("当前 nek 不支持撤回单条排队消息，请更新 nek；Remote SSH 会话需要更新远端 nek");
  const { queueItemId, text, delivery } = input.item;
  const index =
    projector
      ?.snapshot()
      .queue.items.filter((item) => item.delivery.admitted === delivery.admitted)
      .findIndex((item) => item.queueItemId === queueItemId) ?? -1;
  if (!projector || index < 0) return false;
  const forget = projector.queueImages.expectWithdrawal(queueItemId);
  let removed = false;
  try {
    const behavior = delivery.admitted === "guide" ? "steer" : "followUp";
    ({ removed } = await client.call({ type: "remove_queued_input", behavior, index, text }));
    return removed;
  } finally {
    if (!removed) forget();
  }
}

/** 按原 kind/顺序重投正文与原附件；失败明确中断，不能静默丢掉剩余输入。 */
export async function requeueQueue(
  context: NekAgentCommandContext,
  sessionKey: string,
  queue: NekStatusQueue,
): Promise<void> {
  const target = context.writableTarget(sessionKey);
  const hasFiles =
    queue.inputs &&
    [...queue.inputs.steering, ...queue.inputs.followUp].some((input) => input.attachments?.length);
  if (hasFiles && target.capabilities?.promptAttachments !== 1)
    throw new Error("当前 nek 不支持文件附件，请更新 nek；Remote SSH 会话需要更新远端 nek");
  for (const kind of ["steering", "followUp"] as const) {
    for (const [index, message] of queue[kind].entries()) {
      const attachments = queue.inputs?.[kind][index]?.attachments;
      await target.client.call({
        type: kind === "steering" ? "steer" : "follow_up",
        message,
        ...(attachments?.length
          ? {
              attachments: attachments.map(({ path, fileName, mimeType }) => ({
                path,
                fileName,
                mimeType,
              })),
            }
          : {}),
      });
    }
  }
}

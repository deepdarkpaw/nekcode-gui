import { randomUUID } from "node:crypto";
import { NEK_PROMPT_ATTACHMENT_LIMITS, type NekImageContent } from "@zcode/shared/nek-protocol";
import type { AttachmentRef, QueueItem } from "@zcode/shared/zcode-protocol-v4";
import { nekImageByteLength } from "./nekUserImages.js";

type Lane = "guide" | "queue";
interface Submission {
  text: string;
  lane: Lane;
  refs: AttachmentRef[];
}

// 保证预览额度至少可以容纳一个完整的合法请求。只保留原始输入的引用，不复制数据。
const MAX_PREVIEW_BYTES =
  NEK_PROMPT_ATTACHMENT_LIMITS.maxImageBytes * NEK_PROMPT_ATTACHMENT_LIMITS.maxCount;
const MAX_STAGED = 64;

/**
 * nek 的 queue_update 只包含两个 FIFO 的文本。这里延续每一条的身份，并保留本进程提交的图片，
 * 绝不把字节或路径放进帧。
 */
export class NekQueueImages {
  /** 正在撤回的条目：它会从队列中间离开，不能按“队首消费”对齐。 */
  private readonly withdrawing = new Set<string>();
  private serial = 0;
  private readonly staged: Submission[] = [];
  private readonly images = new Map<string, NekImageContent>();
  private bytes = 0;

  /** 在 RPC 前登记：队列事件与 ACK 可能以任一顺序到达。 */
  stage(text: string, lane: Lane, images: readonly NekImageContent[]) {
    const refs = images.map((image, index) => ({
      ref: `nek-image:queued:${randomUUID()}`,
      fileName: `image-${index + 1}.${image.mimeType.slice(6).replace("jpeg", "jpg")}`,
      mime: image.mimeType,
      bytes: nekImageByteLength(image),
    }));
    const size = refs.reduce((total, ref) => total + ref.bytes, 0);
    if (
      this.staged.length >= MAX_STAGED ||
      this.images.size + refs.length > MAX_STAGED * NEK_PROMPT_ATTACHMENT_LIMITS.maxCount ||
      this.bytes + size > MAX_PREVIEW_BYTES
    )
      throw new Error("排队图片预览空间已满，请等当前步骤结束后重试");
    const entry = { text, lane, refs };
    this.staged.push(entry);
    refs.forEach(({ ref }, i) => this.images.set(ref, images[i]!));
    this.bytes += size;
    return () => {
      const index = this.staged.indexOf(entry);
      if (index < 0) return;
      this.staged.splice(index, 1);
      this.release(refs);
    };
  }

  /** 撤回前登记；没有撤回成功时调用返回值取消。 */
  expectWithdrawal(queueItemId: string): () => void {
    this.withdrawing.add(queueItemId);
    return () => this.withdrawing.delete(queueItemId);
  }

  /** 两次更新之间留下来的条目；正文对不上（例如整队重投）时没有可延续的条目。 */
  private retained(before: readonly QueueItem[], after: readonly QueueItem[]) {
    const kept = before.filter((item) => !this.withdrawing.has(item.queueItemId));
    // 登记后、撤回生效前也可能有别的更新：队列没有变短时先按原队列比，正文相同的条目才不会误判。
    const candidates = after.length < before.length ? [kept, before] : [before, kept];
    for (const items of candidates) {
      const tail = items.slice(Math.max(0, items.length - after.length));
      if (tail.every((item, i) => item.text === after[i]?.text)) return tail;
    }
    return undefined;
  }

  /** 队首消费、队尾追加、中间撤回；同文输入按位置保留，两个队列独立，不能按正文做全局查找。 */
  reconcile(previous: readonly QueueItem[], next: QueueItem[]) {
    for (const lane of ["guide", "queue"] as const) {
      const before = previous.filter((item) => item.delivery.admitted === lane);
      const after = next.filter((item) => item.delivery.admitted === lane);
      const retained = this.retained(before, after);
      for (const item of before) {
        if (retained?.includes(item)) continue;
        this.withdrawing.delete(item.queueItemId);
        this.release(item.attachments);
      }
      after.forEach((item, i) => {
        const known = retained?.[i];
        const id = known?.queueItemId ?? `nek-queue:${++this.serial}`;
        item.queueItemId = id;
        item.sourceCommandId = id;
        if (!known) return;
        item.attachments = known.attachments;
        item.admittedAt = known.admittedAt;
      });
      if (!retained) continue;
      for (const item of after.slice(retained.length)) {
        const index = this.staged.findIndex((entry) => entry.lane === lane);
        const entry = this.staged[index];
        if (!entry || entry.text !== item.text) continue;
        item.attachments = entry.refs;
        this.staged.splice(index, 1);
      }
    }
    return next;
  }

  read(ref: string) {
    const image = this.images.get(ref);
    if (!image) throw new Error("排队图片已失效，请在正式消息中查看");
    return image;
  }

  clear() {
    this.images.clear();
    this.withdrawing.clear();
    this.staged.length = 0;
    this.bytes = 0;
  }

  private release(refs: readonly AttachmentRef[]) {
    for (const item of refs) if (this.images.delete(item.ref)) this.bytes -= item.bytes;
  }
}

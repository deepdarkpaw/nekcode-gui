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

/** nek 的 queue_update 只包含两个 FIFO 的文本。保留本进程提交的图片，绝不把字节或路径放进帧。 */
export class NekQueueImages {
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

  /** 队首消费、队尾追加；同文输入按位置保留，两个队列独立，不能按正文做全局查找。 */
  reconcile(previous: readonly QueueItem[], next: QueueItem[]) {
    for (const lane of ["guide", "queue"] as const) {
      const before = previous.filter((item) => item.delivery.admitted === lane);
      const after = next.filter((item) => item.delivery.admitted === lane);
      const consumed = Math.max(0, before.length - after.length);
      const retained = before.slice(consumed);
      const aligned = retained.every((item, i) => item.text === after[i]?.text);
      for (const item of before.slice(0, aligned ? consumed : before.length))
        this.release(item.attachments);
      if (!aligned) continue;
      retained.forEach((item, i) => {
        after[i]!.attachments = item.attachments;
      });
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
    this.staged.length = 0;
    this.bytes = 0;
  }

  private release(refs: readonly AttachmentRef[]) {
    for (const item of refs) if (this.images.delete(item.ref)) this.bytes -= item.bytes;
  }
}
